import { all } from '../catalog';

// Keep the reporting service independent of Markdown and private build metadata.
export function GET() {
  return Response.json(all.map(({ slug, title, category, series }) => ({
    slug, title, category, series,
  })));
}
