# Diagrams

## Flowchart

```mermaid
flowchart LR
  A[Markdown file] --> B{Has diagrams?}
  B -- yes --> C[pele renders SVG]
  B -- no --> D[Shiki + KaTeX]
  C --> E((Viewer))
  D --> E
  subgraph Rendering
    C
    D
  end
```

## Sequence

```mermaid
sequenceDiagram
  autonumber
  participant U as User
  participant W as Webview
  participant R as Rust
  U->>W: ⌘O open file
  W->>R: read_text(path)
  R-->>W: contents
  W->>W: render + sanitize
  Note over W,R: file watcher emits fs:file-changed
  R-)W: change event
  W-->>U: re-rendered view
```

## Class

```mermaid
classDiagram
  class TreeState {
    +string root
    +Set expanded
    +toggle(dir)
    +reveal(path)
  }
  class FileIndexState {
    +string[] files
    +resolve(target) string
  }
  TreeState <.. Sidebar
  FileIndexState <.. Sidebar
```

## State

```mermaid
stateDiagram-v2
  [*] --> Empty
  Empty --> Folder: open folder
  Empty --> Document: open file
  Folder --> Document: click file
  Document --> Document: navigate
  Document --> [*]: close tab
```

## Entity relationship

```mermaid
erDiagram
  USER ||--o{ ORDER : places
  ORDER ||--|{ LINE_ITEM : contains
  PRODUCT ||--o{ LINE_ITEM : "ordered in"
```

## Gantt

```mermaid
gantt
  title Release plan
  dateFormat YYYY-MM-DD
  section Build
  Renderer      :done,    r1, 2026-11-01, 4d
  Sidebar       :active,  s1, after r1, 3d
  section Ship
  Testing       :         t1, after s1, 3d
  Release       :crit,    rel, after t1, 1d
```

## Pie

```mermaid
pie title Time spent
  "Rendering" : 45
  "UI" : 30
  "Rust" : 15
  "Testing" : 10
```

## Mindmap

```mermaid
mindmap
  root((Quire))
    Rendering
      Markdown
      Math
      Diagrams
    Navigation
      Sidebar
      Tabs
      Quick open
```

## Git graph

```mermaid
gitGraph
  commit
  branch feature
  checkout feature
  commit
  commit
  checkout main
  merge feature
  commit
```

## Timeline

```mermaid
timeline
  title Markdown history
  2004 : Markdown created
  2014 : CommonMark
  2017 : GFM spec
  2020 : Obsidian launches
```

## Syntax error (should show a readable error)

```mermaid
flowchart TD
  A --> 
  B -->> [[[
```

## Large flowchart

```mermaid
flowchart TD
  start([Start]) --> a1[Step 1] --> a2[Step 2] --> a3[Step 3] --> a4[Step 4]
  a4 --> b1{Branch} -->|left| c1[Left 1] --> c2[Left 2] --> done([Done])
  b1 -->|right| d1[Right 1] --> d2[Right 2] --> d3[Right 3] --> done
  b1 -->|middle| e1[Middle] --> done
  a2 -.-> d2
  a3 ==> c2
```
