# Student chat contact ownership: exact read-only diagnosis

Baseline b78c23e5b2d84e371b68e135c6f27ab4a2216538 tree f6e04b9cd8aac744647812d0a73fe769ad3d3a57; candidate 9e668b924781c0c0de335ec57f588772cc8199bc tree 24a3a6aed324db023b6d953e1392da4648ac272e. Run chat-student-diagnostic.cjs DIST old|src using Playwright and Chromium; normal compiled student dashboard, actual topbar Chat then Contacts clicks. No state injection (store only observed), all API traffic intercepted synthetic loopback GETs, two synthetic enrolled courses 701/702, no person data or writes.

Both exact builds, 2/2 actual:
- Hidden drawer mount has C1,A1 held. Real topbar opening launches C2,A2,B1. Current A/B displayed. Release old A1; old B2 dispatched, then replaces displayed groups Current A/B -> Prior A/B and mixes four contacts. No page or console errors.
- Hold both A1 and A2; release old A1. Old supplies Prior A/B and clears loadingLists even though A2 still held. Release new A2; visible groups update, flat list contains both pairs. Both branches final wire C1,A1,C2,A2,B1,B2, recent conversations and system message read also repeated. This is synthetic timing, not actual membership/permissions or proof of real production exposure.

Raw local logs SHA256 old 3b8940e29a43575772d28be3de8bdd8472962ec80d3d7d79d5302dc5b7ff9bf1 / candidate 5cfcb72fdfd1aa408ba415ca6170d492eeb4987e0fd2037dbac7ea586e111516.

Source: frontend/src/stores/chat.ts loadLists, scope counter only changes on teacher course; student per-course await directly mutates shared contacts, old branch can clear loading and replace groups. The ChatDrawer component itself is a user-protected path; **do not change it**. Potential subsequent store-only change: student-specific list ownership, current-only publication of local full lists and loading state, stop old fan-out, preserve role/course membership/filter semantics, current retry/refresh and existing teacher behavior. Do not widen access, change permissions, introduce new endpoints, change backend contract or communicate with anyone. No source change in this diagnostic.
