# TASK-038 — Mask apiKey in GET /model-providers Response

**Severity**: P1 | **Category**: Security | **Effort**: S | **Depends on**: TASK-013 (encryption) — do TASK-013 first

---

## Context

`apps/api/src/routes/modelProviders.ts` — `GET /api/v1/model-providers` returns the full plaintext `apiKey` field. Even after TASK-013 (encryption at rest) is done, the GET response will decrypt and return the full key to the browser if this is not fixed. The browser has no need for the full key — it only needs to know a key exists and its last 4 chars for identification.

## File to Change

**File**: `apps/api/src/routes/modelProviders.ts`

Find the GET handler(s) (list and single provider):

```typescript
// BEFORE
const providers = await ModelProvider.find({ userId: req.user!.id });
return res.json({ success: true, data: { providers } });
```

**Replace with**:
```typescript
import { decrypt } from '../utils/encryption'; // after TASK-013
// OR if encryption not yet done, just mask without decrypting:

function maskApiKey(key: string): string {
  if (!key) return '';
  if (key.length <= 4) return '****';
  return `...${key.slice(-4)}`;
}

const providers = await ModelProvider.find({ userId: req.user!.id });
const safProviders = providers.map(p => {
  const obj = p.toObject();
  obj.apiKey = maskApiKey(obj.apiKey); // never return full key to client
  return obj;
});
return res.json({ success: true, data: { providers: safProviders } });
```

Apply the same masking to the single provider GET (`GET /:id`) response.

The full key is only needed server-side when making AI calls. The decrypt-for-use flow belongs in the service layer, not the route response.

## Verification

1. Create a model provider with key `sk-1234567890abcdef`
2. `GET /model-providers` → response shows `apiKey: "...cdef"`
3. Full key `sk-1234567890abcdef` never appears in any API response
4. AI validation using that provider still works (server-side decrypt for use)

## Definition of Done
- [ ] All GET responses for model providers return masked key only
- [ ] Full key never transmitted to client
- [ ] AI calls that use the key work correctly (server-side only)
- [ ] Build passes
