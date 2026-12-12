# Product / UX

## Goal
Users think conversationally while AI organizes their *expressed* ideas, evidence, questions and decisions into an evolving graph. No access to hidden model reasoning is required. A node represents a meaningful topic, not a message. Graph is a network, not merely a tree.

## Core journey
Local start (no login) OR multi-user register -> confirm email -> log in; then onboarding (choose provider, enter API key, test, save) -> create project -> type a message -> receive streamed response -> graph updates automatically -> select another branch and continue with relevant linked context. Users can also operate a project without a key for manual editing.

## Screens
- Auth: register, login, email confirmation, forgot/reset password, logout. Clear localized errors and loading states.
- Projects: searchable list, create/rename/archive/delete with confirmation. Private by default.
- Workspace: desktop split pane, collapsible chat and graph; mobile switches between chat and graph. Header project name, provider/model, sync state, undo/redo. Canvas pan/zoom/fit, minimap, search, keyboard navigation, auto-layout on request, preserve manually pinned positions.
- Chat: project-wide or node-focused; show current scope, context sources, streamed text, stop/retry, graph changes per turn. Clicking a citation opens the source node/message. Users may switch scope manually; project-wide Agent can route by topic.
- Node inspector: title, summary, type, status, evidence, related nodes, edit history, original messages. Node types topic/question/idea/fact/decision/risk/task. Status proposed/active/confirmed/superseded/archived. Facts distinguish unverified and verified with source; no automatic confirmation of user decisions.
- Settings: account, providers, add/replace/test/remove key, masked identifier and last test status; model selection; key usage explanation; export/delete project and account.

## Manual and agent editing
Manual: create node via toolbar/context menu, edit fields, move, pin, connect/disconnect nodes, merge with preview, archive/delete, undo/redo. Agent: commands such as “Tách nhánh dữ liệu thành API và website”, “Liên kết UX với ngân sách”, “Sửa quyết định thành ưu tiên mobile”. Natural conversation also updates graph automatically without requiring confirmation for low-risk additions/updates. Show subtle changes and an activity timeline; allow undo. Destructive or ambiguous changes require explicit preview/confirmation. Preserve confirmed decisions unless user explicitly changes them; keep previous version. Do not reorganize canvas unexpectedly while user is editing.

## Example
Root: App tìm giá đồ ăn. Branches: UX, Data, Budget. UX linked to Data because map markers depend on price availability. Budget linked to UX and Data. In UX chat ask “Nếu nguồn giá không đầy đủ thì giao diện nên làm gì?” Agent retrieves Data summary and evidence, answers with provenance, creates a risk/UX proposal and links Data. User manually corrects Data, subsequent UX turns see the latest saved revision. No duplicate branch for same concept by default.

## Non-goals
No collaboration, public sharing, autonomous internet browsing, marketplace, payment, feature licensing, cross-device sync or native mobile app in v1. Export JSON and Markdown. Use original neutral UI design, no copied brand assets.

## Open-source UX
Default locale English; Vietnamese supported; Japanese-ready translation structure. No project/node count limits tied to payment. Technical safety bounds remain documented. Mode-specific screens: local does not display account signup; multi-user requires registration/login. Local workspace starts without any external account. Import/export works in both modes. Distinguish provider cost from software cost. Show graph update, provenance, conflict and impact-review states without blocking normal chat.
