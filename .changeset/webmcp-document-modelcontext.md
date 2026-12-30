---
"@agent-native/actions": patch
---

`registerWebMcpTools()` now registers on `document.modelContext`, where Chrome exposes WebMCP, with `navigator.modelContext` as a fallback, and accepts a `signal` that unregisters the tools when aborted.
