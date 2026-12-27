//! The centre saves weighted children under a row, even when the panes stand one above another.
//! The panel's numbered places keep their own representation.

use super::{Axis, Node, Part, SplitLayout};
use crate::identity::RowId;
use serde::{Deserialize, Deserializer, Serialize, Serializer};

#[derive(Serialize, Deserialize)]
struct Tree {
    root: Block,
    used: Vec<RowId>,
    zoomed: bool,
}

#[derive(Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
enum Block {
    Row {
        children: Vec<Child>,
    },
    Column {
        children: Vec<Child>,
    },
    #[serde(rename = "block")]
    Pane {
        content: RowId,
    },
}

#[derive(Serialize, Deserialize)]
struct Child {
    size: Size,
    #[serde(flatten)]
    block: Block,
}

#[derive(Serialize, Deserialize)]
struct Size {
    weight: f32,
}

impl From<&Node<RowId>> for Block {
    fn from(node: &Node<RowId>) -> Self {
        let (axis, parts) = match node {
            Node::Pane(content) => {
                return Self::Pane {
                    content: content.clone(),
                };
            }
            Node::Split { axis, parts } => (axis, parts),
        };
        let children = parts
            .iter()
            .map(|part| Child {
                size: Size { weight: part.share },
                block: Self::from(&part.node),
            })
            .collect();
        match axis {
            Axis::Row => Self::Row { children },
            Axis::Column => Self::Column { children },
        }
    }
}

impl From<Block> for Node<RowId> {
    fn from(block: Block) -> Self {
        let (axis, children) = match block {
            Block::Pane { content } => return Self::Pane(content),
            Block::Row { children } => (Axis::Row, children),
            Block::Column { children } => (Axis::Column, children),
        };
        let parts = children
            .into_iter()
            .map(|child| Part {
                share: child.size.weight,
                node: child.block.into(),
            })
            .collect();
        Self::Split { axis, parts }
    }
}

pub fn serialize<S: Serializer>(layout: &SplitLayout<RowId>, serializer: S) -> Result<S::Ok, S::Error> {
    let root = match Block::from(&layout.root) {
        row @ Block::Row { .. } => row,
        block => Block::Row {
            children: vec![Child {
                size: Size { weight: 1. },
                block,
            }],
        },
    };
    Tree {
        root,
        used: layout.used.clone(),
        zoomed: layout.zoomed,
    }
    .serialize(serializer)
}

pub fn deserialize<'de, D: Deserializer<'de>>(deserializer: D) -> Result<SplitLayout<RowId>, D::Error> {
    let Tree { root, used, zoomed } = Tree::deserialize(deserializer)?;
    let root = match root {
        Block::Row { mut children } if children.len() == 1 => children.remove(0).block,
        root => root,
    };
    let layout = SplitLayout {
        root: root.into(),
        used,
        zoomed,
    };
    let panes = layout.panes();
    if panes.len() < 2 || panes.len() != layout.used.len() || !panes.iter().all(|(id, _)| layout.used.contains(id)) {
        return Err(serde::de::Error::custom("expected the panes of a split in focus order"));
    }
    Ok(layout)
}
