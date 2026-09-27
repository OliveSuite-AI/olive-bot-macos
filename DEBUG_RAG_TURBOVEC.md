# Debug Logging Added for Turbovec Query/Vector Inspection

I've added debug logging to help inspect Turbovec vector search operations in the Olive RAG system. The logs will appear in the console when knowledge base operations are performed.

## Files Modified

### 1. `/Users/sambit/Documents/pocketpal-macos/macos/app/rag/service.cjs`

**In `ingestImpl` function (around line 110):**
```javascript
console.log(`[RAG DEBUG] Building Turbovec index: snapshotKey=${snapshotKey}, vectorCount=${vectors.length}, vectorDimension=${vectors[0]?.length || 0}`);
await requireNative().buildIndex(snapshotKey, ids, json(vectors));
console.log(`[RAG DEBUG] Turbovec index built successfully`);
```
- Logs when building the vector index during knowledge ingestion
- Shows snapshot key, number of vectors, and vector dimension

**In `retrieveImpl` function (around line 144):**
```javascript
console.log(`[RAG DEBUG] Turbovec search: snapshotKey=${manifest.snapshotKey}, queryVectorLength=${queryVector?.length || 0}, candidateCount=${candidateIds.length}`);
const vector = await requireNative().searchIndex(manifest.snapshotKey, queryVector, candidateIds, 20);
console.log(`[RAG DEBUG] Turbovec search results: returned ${vector.length} matches`);
if (vector.length > 0) {
  console.log(`[RAG DEBUG] Top match score: ${vector[0]?.score?.toFixed(4) || 'N/A'}`);
}
```
- Logs before and after each Turbovec search query
- Shows snapshot key, query vector length, number of candidates
- Returns count and top match score

**In `retrieveImpl` function (around line 160):**
```javascript
console.log(`[RAG DEBUG] Final results: matches=${matches.length}, ranked=${ranked.length}, contextLength=${contextText?.length || 0}`);
```
- Logs final results after score fusion and context building
- Shows number of final matches, ranked candidates, and context length

### 2. `/Users/sambit/Documents/pocketpal-macos/macos/app/rag/core.cjs`

**In `extractQuery` function (around line 73):**
```javascript
console.log(`[RAG DEBUG] Query extraction: text="${text}", terms=${result.terms}, filters=${JSON.stringify(result.filters)}`);
return result;
```
- Logs query preprocessing results
- Shows original text, extracted terms, and applied filters

**In `filterCandidates` function (around line 88):**
```javascript
if (Object.keys(filters).length > 0) {
  console.log(`[RAG DEBUG] Filtering candidates: ${list.length} total chunks with filters ${JSON.stringify(filters)}`);
}
const filtered = list.filter(...);
if (Object.keys(filters).length > 0) {
  console.log(`[RAG DEBUG] After filtering: ${filtered.length} candidates`);
}
return filtered;
```
- Logs metadata filtering operations
- Shows before/after candidate counts when filters are applied

## How to Use

1. **Enable Console Logging:** Make sure your development environment shows console logs
2. **Perform Knowledge Operations:** Import knowledge, chat with a Pal that has knowledge, etc.
3. **Observe Logs:** Look for `[RAG DEBUG]` prefixed messages in the console
4. **Interpret Results:**
   - Index building: Verify vectors are being created with correct dimensions
   - Query extraction: See how your text is processed into search terms/filters
   - Candidate filtering: Check how metadata filters reduce the search space
   - Vector search: See how many results Turbovec returns and their scores
   - Final results: Observe how many matches make it into the final context

## Example Log Flow

```
[RAG DEBUG] Query extraction: text="weather warning Koraput day 1", terms=["weather","warning","koraput","day","1"], filters={"type":"weather_warning","district":"Koraput","day":1}
[RAG DEBUG] Filtering candidates: 15 total chunks with filters {"type":"weather_warning","district":"Koraput","day":1}
[RAG DEBUG] After filtering: 3 candidates
[RAG DEBUG] Turbovec search: snapshotKey=pal_abc123-rag-20260912-..., queryVectorLength=768, candidateCount=3
[RAG DEBUG] Turbovec search results: returned 3 matches
[RAG DEBUG] Top match score: 0.8723
[RAG DEBUG] Final results: matches=2, ranked=3, contextLength=1245
```

## Removing Debug Logging

To remove the debug logging later, simply revert the added `console.log()` statements or delete the lines containing `[RAG DEBUG]`.

## Notes

- These debug statements have minimal performance impact as they're only console logs
- The vector lengths shown (typically 768 or 1024) come from the embedding model
- Scores from Turbovec are similarity scores (higher = more similar)
- The final context length shows how much text is actually sent to the LLM
