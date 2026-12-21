import useSWR from 'swr'

export function useRoutePrivacy() {
  const { data: masked = false, mutate } = useSWR<boolean>(
    'route-privacy',
    null,
  )
  return { masked, toggle: () => void mutate(!masked, { revalidate: false }) }
}
