// The app bundles .yaml files as text (esbuild's text loader); do the same in tests.
export default {
  plugins: [
    {
      name: "yaml-as-text",
      transform(code: string, id: string) {
        if (id.endsWith(".yaml")) return { code: `export default ${JSON.stringify(code)};`, map: null };
      },
    },
  ],
};
