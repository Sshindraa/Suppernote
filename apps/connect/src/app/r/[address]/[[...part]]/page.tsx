import { notFound } from 'next/navigation';
import RestaurantPage, { generateMetadata as metadataFor } from '../../../restaurant/[slug]/page';

export const dynamic = 'force-dynamic';
type Props = {
  params: Promise<{ address: string; part?: string[] }>;
  searchParams: Promise<Record<string, string | string[]>>;
};
async function resolve({ params, searchParams }: Props) {
  const { address, part = [] } = await params;
  const destination = part[0] ?? 'accueil';
  if (
    part.length > 1 ||
    !['accueil', 'menu', 'reserver', 'cadeaux', 'experiences'].includes(destination)
  )
    notFound();
  return {
    params: Promise.resolve({ slug: address }),
    searchParams: Promise.resolve({ ...(await searchParams), connectPath: destination }),
  };
}
export async function generateMetadata(props: Props) {
  return metadataFor(await resolve(props));
}
export default async function SitePage(props: Props) {
  return RestaurantPage(await resolve(props));
}
