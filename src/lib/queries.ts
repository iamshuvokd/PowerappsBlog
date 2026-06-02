import { useQuery } from "@tanstack/react-query";
import { fetchAuthor, fetchPosts, fetchTags } from "@/lib/api";
import { toArticle } from "@/lib/adapters";

// staleTime: how long cached data is considered fresh (no background refetch).
// gcTime:    how long inactive data stays in the cache before being garbage-collected.
// Articles change infrequently; keeping them in cache for 10 min means fast
// back-navigation and near-instant category/search switching.

export function useArticles() {
  return useQuery({
    queryKey: ["articles"],
    queryFn: async () => {
      const data = await fetchPosts({ pageSize: 100 });
      return data.posts.map(toArticle);
    },
    staleTime: 2 * 60_000,   // 2 min — refetch in background if older
    gcTime: 10 * 60_000,     // 10 min — keep in memory for fast navigation
  });
}

export function useTags() {
  return useQuery({
    queryKey: ["tags"],
    queryFn: async () => (await fetchTags()).tags,
    staleTime: 5 * 60_000,
    gcTime: 30 * 60_000,
  });
}

export function useAuthor() {
  return useQuery({
    queryKey: ["author"],
    queryFn: async () => (await fetchAuthor()).author,
    staleTime: 10 * 60_000,
    gcTime: 60 * 60_000,
  });
}
