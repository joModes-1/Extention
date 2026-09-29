// Leftover duplicate — safe to delete.
//
// This file was created by saving an attached copy of SidebarViewProvider.ts into
// src/ui/, which Windows named with a "-1" suffix. Nothing imports it, but
// tsconfig's include: ["src/**/*"] means the build type-checks it anyway, and its
// stale imports (applyCommitOverride, describeEmptyGitScope — both removed from
// ChatPlanner) failed the build with TS2305.
//
// Emptied so the build passes. Delete it whenever convenient:
//   del src\ui\SidebarViewProvider-1.ts
export {};
