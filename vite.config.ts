import { defineConfig } from 'vite';

// 仓库名是 JuniorOptics，GitHub Pages 项目站点地址为
// https://Moogg000.github.io/JuniorOptics/
// 因此 base 必须带上仓库名，否则 JS/CSS 会 404。
export default defineConfig({
  base: '/JuniorOptics/',
});