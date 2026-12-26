require 'digest'
require 'fileutils'
require 'open-uri'

# CocoaPods has no iroh: its Swift package is one file of Swift and a prebuilt library, both of one release.
IROH = 'v2.0.0'
IROH_PARTS = {
  'IrohLib.swift' => [
    "https://raw.githubusercontent.com/n0-computer/iroh-ffi/#{IROH}/IrohLib/Sources/IrohLib/IrohLib.swift",
    '05af0d13067edd5cc12ccc6cc6c72d81720b841388e84a88402c544460cf90c3'
  ],
  'IrohLib.xcframework.zip' => [
    "https://github.com/n0-computer/iroh-ffi/releases/download/#{IROH}/IrohLib.xcframework.zip",
    '7efda4522c6a8b527a3a9f98520b0dedadde132f601947aa9c7d2bf16acf17ad'
  ]
}.freeze

iroh = File.join(__dir__, 'iroh')
FileUtils.mkdir_p(iroh)
IROH_PARTS.each do |name, (url, sha256)|
  file = File.join(iroh, name)
  next if File.exist?(file) && Digest::SHA256.file(file).hexdigest == sha256

  URI.parse(url).open { |answer| File.binwrite(file, answer.read) }
  raise "#{name} is not the one of #{IROH}" unless Digest::SHA256.file(file).hexdigest == sha256
  next unless name.end_with?('.zip')
  raise "#{name} cannot be unpacked" unless system('unzip', '-qo', file, '-d', iroh)
end

Pod::Spec.new do |s|
  s.name           = 'VibestIroh'
  s.version        = '0.0.1'
  s.summary        = 'The line from the phone to the computer'
  s.license        = 'Apache-2.0'
  s.author         = 'Vibest'
  s.homepage       = 'https://github.com/vibest-dev/vibest'
  s.platforms      = { :ios => '17.5' }
  s.swift_version  = '5.9'
  s.source         = { git: 'https://github.com/vibest-dev/vibest.git' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'

  s.source_files = '*.swift', 'iroh/IrohLib.swift'
  s.vendored_frameworks = 'iroh/Iroh.xcframework'
  s.frameworks = 'SystemConfiguration', 'Network'
  s.libraries = 'resolv'
  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'SWIFT_INCLUDE_PATHS' => '$(inherited) "${PODS_XCFRAMEWORKS_BUILD_DIR}/VibestIroh/Headers"'
  }
end
