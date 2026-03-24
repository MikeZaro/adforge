# Fix Knowledge Base — Debugger Cache

Speed wins. Check here first before investigating.

---

## React / JavaScript

### TypeError: Cannot read properties of undefined (reading 'map')
**Added:** 2026-03-23 | **Confidence:** 99% | **Hits:** 1

**Pattern:**
```
TypeError: Cannot read properties of undefined (reading 'map')
    at ComponentName (path/to/file.jsx:XX:XX)
```

**Root Cause:** Calling `.map()` on state that's `undefined` before async data loads.

**Fix:**
```jsx
// ❌ Bad
const [items, setItems] = useState();

// ✅ Good
const [items, setItems] = useState([]);
```

**Alt fixes:**
- Optional chaining: `items?.map(...)`
- Guard: `items && items.map(...)`
- Loading state: `if (!items) return <Loading />`

---

## Index

| Error Pattern | Language | Section |
|--------------|----------|---------|
| `Cannot read properties of undefined (reading 'map')` | React/JS | [Link](#typeerror-cannot-read-properties-of-undefined-reading-map) |

---

*Format for new entries:*
```markdown
### <Error Title>
**Added:** YYYY-MM-DD | **Confidence:** X% | **Hits:** N

**Pattern:**
<error signature>

**Root Cause:** <one sentence>

**Fix:**
<code>

**Alt fixes:** (optional)
```
