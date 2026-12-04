import type { Metadata } from 'next';
import { MarketDetailView } from '../../../components/markets/MarketDetailView';
import { findCryptoAssetBySlug } from '../../../lib/cryptoAssets';

interface MarketSlugPageProps {
  params: Promise<{
    slug: string;
  }>;
}

export async function generateMetadata({ params }: MarketSlugPageProps): Promise<Metadata> {
  const { slug } = await params;
  const decoded = (() => {
    try {
      return decodeURIComponent(slug);
    } catch {
      return slug;
    }
  })();
  const asset = findCryptoAssetBySlug(decoded);

  if (!asset) {
    return {
      title: 'Market Not Found · Atlas Markets',
      description: 'Explore live L1, L2, DeFi, and AI cryptocurrency markets on Atlas.'
    };
  }

  return {
    title: `${asset.name} (${asset.unit}/USDC) · Live Market | Atlas`,
    description: `Live ${asset.name} (${asset.unit}/USDC) candlestick chart, 24h market stats, and Level 2 order book depth on Atlas.`
  };
}

export default async function MarketDetailPage({ params }: MarketSlugPageProps) {
  const { slug } = await params;
  return <MarketDetailView slug={slug} />;
}
