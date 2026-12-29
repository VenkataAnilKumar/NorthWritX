# Visual Builder components

This folder adapts Sim's workflow canvas for the NorthWrit [Visual Builder](../../../../../../../docs/07-implementation/NorthWrit-Phase-6B-Workspace-Plan.md#phase-6b8--visual-builder--ag05-and-ag14).

- **Upstream.** [simstudioai/sim](https://github.com/simstudioai/sim/tree/856f949a34188e5dbad4f056e957957859ade084) at `856f949a34188e5dbad4f056e957957859ade084`
- **Copyright.** Copyright 2026 Sim Studio, Inc.
- **Terms.** [Apache License 2.0](LICENSE), with the upstream [NOTICE](NOTICE). Nothing here comes from the `ee` folders, which have a separate licence.
- **Canvas library.** `@xyflow/react` 12, the major version Sim uses. MIT. Its attribution link stays visible.
- **Maintenance owner.** NorthWrit web application team. Named owner to be confirmed.

| File | Upstream source | Changes |
| --- | --- | --- |
| WorkflowCanvas.tsx | `preview/components/preview-workflow/preview-workflow.tsx` | Keep the React Flow setup, custom cards and lines, and refitting on resize. Remove stores, execution data, menus and nested workflows. Dragging scrolls the page until the zoom changes. |
| WorkflowBlockView.tsx, SubBlockRowView.tsx | `packages/workflow-renderer/src/workflow-block` | Keep the card, name, type tag, setting rows and one connection per condition row. Use a native button, a CSS border and a vertical flow. |
| WorkflowEdgeView.tsx | `packages/workflow-renderer/src/edge/workflow-edge-view.tsx` | Keep the stepped line and the test path and selection colours. Remove comparison, animation and delete controls. |
| workflow-data.ts | `packages/workflow-renderer/src/dimensions.ts`, `apps/docs/components/workflow-preview/workflow-data.ts` | Keep the card sizes and the conversion to nodes and lines. Lay steps out in one column. |
| CanvasToolbar.tsx | `apps/sim/components/canvas-toolbar.tsx` | Keep Fit to view. Add zoom buttons. Place the controls below the canvas. |
| PreviewEditor.tsx | `preview/components/preview-editor/preview-editor.tsx` | Keep the header, close button and settings area. Settings come from the existing NorthWrit form. |
| canvas.module.css | Tailwind classes in the files above | Use NorthWrit theme tokens. |

`NoticeCanvas.tsx` in the parent folder is NorthWrit code. It maps the Contract Review settings to steps in the order the server applies them.
