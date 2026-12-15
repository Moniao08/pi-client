const esbuild = require('esbuild');
const fs = require('fs');
const path = require('path');

const outDir = path.join(__dirname, '..', 'renderer', 'vendor');
fs.mkdirSync(outDir, { recursive: true });

esbuild.buildSync({
  stdin: {
    contents: `
      import { Marked } from 'marked';
      import hljs from 'highlight.js/lib/common';
      import DOMPurify from 'dompurify';

      export function createMarkdownRenderer() {
        const marked = new Marked({
          gfm: true,
          breaks: true
        });
        return { marked, hljs, DOMPurify };
      }
      window.__PiVendor = { Marked, hljs, DOMPurify };
    `,
    resolveDir: path.join(__dirname, '..'),
    loader: 'js'
  },
  bundle: true,
  minify: true,
  format: 'iife',
  outfile: path.join(outDir, 'vendor.js')
});

console.log('Built renderer/vendor/vendor.js');
