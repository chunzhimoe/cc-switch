import { useQuery, type QueryClient } from "@tanstack/react-query";
import { providersApi } from "@/lib/api/providers";

/** Factory Droid 相关查询的 key，失效缓存时从这里取 */
export const droidKeys = {
  all: ["droid"] as const,
  liveProviderIds: ["droid", "liveProviderIds"] as const,
};

/** 增删改 Droid 供应商后，settings.json 里有哪些自定义模型要重读 */
export function invalidateDroidProviderCaches(queryClient: QueryClient) {
  return queryClient.invalidateQueries({ queryKey: droidKeys.liveProviderIds });
}

export function useDroidLiveProviderIds(enabled: boolean) {
  return useQuery({
    queryKey: droidKeys.liveProviderIds,
    queryFn: () => providersApi.getDroidLiveProviderIds(),
    enabled,
  });
}
