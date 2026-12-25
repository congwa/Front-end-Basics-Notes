import { readFileSync } from 'node:fs';
import { defineConfig } from 'astro/config';
import { unified } from '@astrojs/markdown-remark';
import starlight from '@astrojs/starlight';
import { visit } from 'unist-util-visit';

// Render Mermaid once during the build. In an <img> SVGs have no script access
// to the page, can be zoomed, and do not require a diagram runtime on mobile.
function diagrams() {
  return async (tree, file) => {
    const blocks = [];
    visit(tree, 'code', (node, index, parent) => {
      if (node.lang?.toLowerCase() === 'mermaid') blocks.push({ node, index, parent });
    });
    if (!blocks.length) return;
    const { render } = await import('mermaid');
    for (const {node, index, parent} of blocks) {
      const { svg } = await render('diagram', node.value).catch(error => {
        throw new Error(`Mermaid ${file.path}:${node.position?.start.line} ${error.message}`);
      });
      // A percentage makes an SVG data URL fall back to the browser's default
      // image size. Preserve the diagram's actual layout scale in the article.
      const viewBox = svg.match(/\bviewBox="([^"]+)"/)?.[1].trim().split(/[\s,]+/).map(Number);
      const width = viewBox?.[2];
      if (!Number.isFinite(width) || width <= 0) {
        throw new Error(`Invalid Mermaid viewBox in ${file.path}:${node.position?.start.line}`);
      }
      const sized = svg.replace('width="100%"', `width="${width}"`);
      const data = Buffer.from(sized).toString('base64');
      parent.children[index] = {
        type: 'html',
        value: `<img class="diagram" alt="Mermaid 图解" src="data:image/svg+xml;base64,${data}">`,
      };
    }
  };
}

const { name } = JSON.parse(readFileSync(new URL('./public/manifest.webmanifest', import.meta.url), 'utf8'));

export default defineConfig({
  site: 'https://sub2.org',
  trailingSlash: 'always',
  markdown: { processor: unified({ smartypants: false, remarkPlugins: [diagrams] }) },
  integrations: [
    starlight({
      title: name,
      favicon: '/icons/gouge-64.png',
      locales: { root: { label: '简体中文', lang: 'zh-CN' } },
      head: [
        { tag: 'meta', attrs: { property: 'og:site_name', content: name } },
        { tag: 'link', attrs: { rel: 'manifest', href: '/manifest.webmanifest' } },
        { tag: 'link', attrs: { rel: 'apple-touch-icon', sizes: '180x180', href: '/icons/gouge-180.png' } },
        { tag: 'meta', attrs: { name: 'theme-color', content: '#087464' } },
        { tag: 'meta', attrs: { name: 'apple-mobile-web-app-title', content: name } },
        { tag: 'link', attrs: { rel: 'alternate', type: 'application/rss+xml', href: '/rss.xml', title: name + '的技术笔记' } },
      ],
      customCss: ['./src/styles/site.css'],
      sidebar: [],
      expressiveCode: {
        frames: { removeCommentsWhenCopyingTerminalFrames: false },
        shiki: { langs: [() => import('shiki/langs/elixir-heex.mjs')] },
      },
      routeMiddleware: './src/navigation.ts',
      components: {
        Header: './src/components/Header.astro',
        PageTitle: './src/components/PageTitle.astro',
        MarkdownContent: './src/components/Article.astro',
        Footer: './src/components/Footer.astro',
      },
    }),
  ],
});
