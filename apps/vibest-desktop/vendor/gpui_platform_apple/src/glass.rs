//! vibest: frosted glass. Upstream has no such file.
//!
//! A quad filled with a [`tint`] blurs what was drawn under it before its fill is painted.

use anyhow::{Context as _, Result};
use gpui::{Bounds, Corners, DevicePixels, Hsla, ScaledPixels, Scene, Size};
use objc2::{rc::Retained, runtime::ProtocolObject};
use objc2_foundation::NSString;
use objc2_metal::{
    MTLBlendFactor, MTLBlendOperation, MTLCommandBuffer, MTLCommandEncoder, MTLDevice, MTLLibrary,
    MTLLoadAction, MTLPixelFormat, MTLPrimitiveType, MTLRenderCommandEncoder,
    MTLRenderPassDescriptor, MTLRenderPipelineDescriptor, MTLRenderPipelineState, MTLScissorRect,
    MTLStorageMode, MTLStoreAction, MTLTexture, MTLTextureDescriptor, MTLTextureUsage,
};
use std::{mem, ptr};

/// The hue that marks a tint. A grey does not show its hue, and no other colour has this one.
const HUE: f32 = 0.707_106_77;
/// The blur is worked out at a quarter of the target's width and height: `GLASS_SCALE` in
/// shaders.metal.
const SCALE: usize = 4;

/// `color` as a glass surface's fill: what is behind the surface is blurred by a Gaussian with
/// a deviation of `blur` points, and `color` is painted over that with its alpha.
///
/// Of the colour only the lightness and the alpha are kept, so a tint is always grey: the mark
/// takes the place of the hue, and the saturation, far too small to be seen, carries the blur
/// and the alpha. With that alpha the renderer can tell how far a surface that is fading in or
/// out has come, and fade the blur with it.
pub fn tint(color: Hsla, blur: f32) -> Hsla {
    let mark = blur.round() * 256. + (color.a * 255.).round();
    Hsla {
        h: HUE,
        s: mark / (1 << 24) as f32,
        ..color
    }
}

/// One glass surface of a scene.
pub(crate) struct Glass {
    /// The index of its quad in the scene.
    pub quad: usize,
    /// Its visible part in the target's pixels: left, top, right and bottom.
    region: [usize; 4],
    uniforms: Uniforms,
}

/// `GlassUniforms` in shaders.metal.
#[repr(C)]
struct Uniforms {
    bounds: Bounds<ScaledPixels>,
    corner_radii: Corners<ScaledPixels>,
    target: [f32; 2],
    deviation: f32,
    coverage: f32,
}

/// The glass surfaces of a scene in paint order. `scale` is the target's pixels per point.
pub(crate) fn find(scene: &Scene, scale: f32, target: Size<DevicePixels>) -> Vec<Glass> {
    let target = [target.width.0 as f32, target.height.0 as f32];
    let glass = |(quad_index, quad): (usize, &gpui::Quad)| {
        let fill = quad.background.as_solid()?;
        if fill.h != HUE || fill.a <= 0. {
            return None;
        }
        let visible = quad.bounds.intersect(&quad.content_mask.bounds);
        let end = visible.bottom_right();
        let region = [
            visible.origin.x.0.clamp(0., target[0]).floor() as usize,
            visible.origin.y.0.clamp(0., target[1]).floor() as usize,
            end.x.0.clamp(0., target[0]).ceil() as usize,
            end.y.0.clamp(0., target[1]).ceil() as usize,
        ];
        if region[0] >= region[2] || region[1] >= region[3] {
            return None;
        }
        let mark = (fill.s * (1 << 24) as f32).round();
        let (blur, alpha) = ((mark / 256.).floor(), mark % 256. / 255.);
        Some(Glass {
            quad: quad_index,
            region,
            uniforms: Uniforms {
                bounds: quad.bounds,
                corner_radii: quad.corner_radii,
                target,
                deviation: blur * scale / SCALE as f32,
                coverage: (fill.a / alpha).min(1.),
            },
        })
    };
    scene.quads.iter().enumerate().filter_map(glass).collect()
}

/// Blurs parts of a render target in place.
pub(crate) struct GlassBlur {
    across: Retained<ProtocolObject<dyn MTLRenderPipelineState>>,
    down: Retained<ProtocolObject<dyn MTLRenderPipelineState>>,
    /// Holds a surface's backdrop between the two passes. Made when the first surface is
    /// drawn, and again when the target's size changes.
    scratch: Option<Retained<ProtocolObject<dyn MTLTexture>>>,
}

impl GlassBlur {
    pub fn new(
        device: &ProtocolObject<dyn MTLDevice>,
        library: &ProtocolObject<dyn MTLLibrary>,
    ) -> Result<Self> {
        Ok(Self {
            across: pipeline(
                device,
                library,
                "glass_across_fragment",
                SCRATCH_FORMAT,
                false,
            )?,
            down: pipeline(
                device,
                library,
                "glass_down_fragment",
                MTLPixelFormat::BGRA8Unorm,
                true,
            )?,
            scratch: None,
        })
    }

    /// Blurs what `target` holds behind `glass`, inside its rounded corners. Encodes whole
    /// passes, so no other pass may be open on the command buffer.
    pub fn draw(
        &mut self,
        device: &ProtocolObject<dyn MTLDevice>,
        command_buffer: &ProtocolObject<dyn MTLCommandBuffer>,
        target: &ProtocolObject<dyn MTLTexture>,
        glass: &Glass,
    ) -> Result<()> {
        let scratch = self.scratch_for(device, target)?;
        let [left, top, right, bottom] = glass.region;
        // The second pass reads three deviations above and below the surface, and both one
        // pixel around what they read, for linear filtering.
        let reach = (3. * glass.uniforms.deviation).ceil() as usize + 1;
        let read = [
            (left / SCALE).saturating_sub(1),
            (top / SCALE).saturating_sub(reach),
            (right.div_ceil(SCALE) + 1).min(scratch.width()),
            (bottom.div_ceil(SCALE) + reach).min(scratch.height()),
        ];
        pass(command_buffer, &self.across, target, &scratch, read, glass)?;
        pass(
            command_buffer,
            &self.down,
            &scratch,
            target,
            glass.region,
            glass,
        )
    }

    fn scratch_for(
        &mut self,
        device: &ProtocolObject<dyn MTLDevice>,
        target: &ProtocolObject<dyn MTLTexture>,
    ) -> Result<Retained<ProtocolObject<dyn MTLTexture>>> {
        let (width, height) = (
            target.width().div_ceil(SCALE),
            target.height().div_ceil(SCALE),
        );
        if let Some(scratch) = &self.scratch
            && scratch.width() == width
            && scratch.height() == height
        {
            return Ok(scratch.clone());
        }
        let descriptor = MTLTextureDescriptor::new();
        // SAFETY: A quarter of the size of an existing render target, rounded up.
        unsafe {
            descriptor.setWidth(width);
            descriptor.setHeight(height);
        }
        descriptor.setPixelFormat(SCRATCH_FORMAT);
        descriptor.setUsage(MTLTextureUsage::RenderTarget | MTLTextureUsage::ShaderRead);
        descriptor.setStorageMode(MTLStorageMode::Private);
        let scratch = device
            .newTextureWithDescriptor(&descriptor)
            .context("allocating the glass texture")?;
        self.scratch = Some(scratch.clone());
        Ok(scratch)
    }
}

/// Finer than the target's eight bits, so that a blur leaves no steps.
const SCRATCH_FORMAT: MTLPixelFormat = MTLPixelFormat::RGBA16Float;

/// Draws `region` of `destination` from `source` and keeps the rest of it.
fn pass(
    command_buffer: &ProtocolObject<dyn MTLCommandBuffer>,
    pipeline: &ProtocolObject<dyn MTLRenderPipelineState>,
    source: &ProtocolObject<dyn MTLTexture>,
    destination: &ProtocolObject<dyn MTLTexture>,
    region: [usize; 4],
    glass: &Glass,
) -> Result<()> {
    let descriptor = MTLRenderPassDescriptor::new();
    // SAFETY: Index zero is within the render pass's color attachment array.
    let attachment = unsafe { descriptor.colorAttachments().objectAtIndexedSubscript(0) };
    attachment.setTexture(Some(destination));
    attachment.setLoadAction(MTLLoadAction::Load);
    attachment.setStoreAction(MTLStoreAction::Store);
    let encoder = command_buffer
        .renderCommandEncoderWithDescriptor(&descriptor)
        .context("creating a glass command encoder")?;
    let [left, top, right, bottom] = region;
    encoder.setRenderPipelineState(pipeline);
    encoder.setScissorRect(MTLScissorRect {
        x: left,
        y: top,
        width: right - left,
        height: bottom - top,
    });
    // SAFETY: Metal copies the uniforms, whose layout is the shader's `GlassUniforms`, and
    // retains the texture. The vertex shader makes its three vertices from their index alone.
    unsafe {
        encoder.setFragmentTexture_atIndex(Some(source), 0);
        encoder.setFragmentBytes_length_atIndex(
            ptr::NonNull::from(&glass.uniforms).cast(),
            mem::size_of::<Uniforms>(),
            0,
        );
        encoder.drawPrimitives_vertexStart_vertexCount(MTLPrimitiveType::Triangle, 0, 3);
    }
    encoder.endEncoding();
    Ok(())
}

/// With `replacing`, the shader's second output says how much of the target's colour and alpha
/// its first output takes the place of. Ordinary blending would add the two alphas up where a
/// window's background is translucent.
fn pipeline(
    device: &ProtocolObject<dyn MTLDevice>,
    library: &ProtocolObject<dyn MTLLibrary>,
    fragment: &str,
    format: MTLPixelFormat,
    replacing: bool,
) -> Result<Retained<ProtocolObject<dyn MTLRenderPipelineState>>> {
    let function = |name: &str| {
        library
            .newFunctionWithName(&NSString::from_str(name))
            .with_context(|| format!("locating {name}"))
    };
    let vertex_fn = function("glass_vertex")?;
    let fragment_fn = function(fragment)?;
    let descriptor = MTLRenderPipelineDescriptor::new();
    descriptor.setLabel(Some(&NSString::from_str(fragment)));
    descriptor.setVertexFunction(Some(vertex_fn.as_ref()));
    descriptor.setFragmentFunction(Some(fragment_fn.as_ref()));
    // SAFETY: Index zero is within the pipeline's color attachment array.
    let attachment = unsafe { descriptor.colorAttachments().objectAtIndexedSubscript(0) };
    attachment.setPixelFormat(format);
    attachment.setBlendingEnabled(replacing);
    attachment.setRgbBlendOperation(MTLBlendOperation::Add);
    attachment.setAlphaBlendOperation(MTLBlendOperation::Add);
    attachment.setSourceRGBBlendFactor(MTLBlendFactor::One);
    attachment.setSourceAlphaBlendFactor(MTLBlendFactor::One);
    attachment.setDestinationRGBBlendFactor(MTLBlendFactor::OneMinusSource1Color);
    attachment.setDestinationAlphaBlendFactor(MTLBlendFactor::OneMinusSource1Alpha);
    device
        .newRenderPipelineStateWithDescriptor_error(&descriptor)
        .with_context(|| format!("creating the {fragment} pipeline"))
}
