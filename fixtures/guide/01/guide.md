## Filters get a scope
A filter now belongs to a feed, a category, an account or all feeds: everything below takes a `FilterScope`.
@diff core/filter.ts:11-21

## The query language
`parseQuery` and `matchQuery` replace the legacy matcher; a post that cannot answer a term gives `undefined`.
@diff core/filter-query.ts

## Applying the filters to a post
Filters of the feed come first, then those of wider scopes; the first match wins.
@diff core/filter.ts:1-5
@diff core/filter.ts:22-40

## Saved posts follow a change of the filters
`addFilter` recalculates the posts of its scope, and `recalcPosts` now deletes posts as well as moving them.
@diff core/filter.ts:42-46
@diff core/post.ts:15-41
@diff core/refresh.ts

## Tests
The query language case by case, then the refresh that now goes through `applyFilters`.
@diff core/test/filter-query.test.ts
@diff core/test/refresh.test.ts
