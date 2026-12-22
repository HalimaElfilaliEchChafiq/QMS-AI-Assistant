/** Ladle component workshop (docs/DESIGN.md, "Component workshop"). */
export default {
  stories: 'components/**/*.stories.tsx',
  viteConfig: '.ladle/vite.config.ts',
  outDir: '.ladle/build',
  addons: {
    // The product has one theme in the brief; dark mode is not designed yet.
    theme: { enabled: false },
    rtl: { enabled: false },
  },
};
