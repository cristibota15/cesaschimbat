import reactHooks from "eslint-plugin-react-hooks";
import rootConfig from "../../eslint.config.mjs";

export default [
  { ignores: [".next/**", "next-env.d.ts", "playwright-report/**", "test-results/**"] },
  ...rootConfig,
  {
    files: ["**/*.{ts,tsx}"],
    plugins: { "react-hooks": reactHooks },
    rules: {
      ...reactHooks.configs.recommended.rules,
      // API text is plain text. Rendering it as HTML is never allowed.
      "no-restricted-syntax": [
        "error",
        {
          selector: "JSXAttribute[name.name='dangerouslySetInnerHTML']",
          message: "Do not render HTML strings. API text is plain text; render it as React text nodes.",
        },
        {
          selector: "Property[key.name='dangerouslySetInnerHTML']",
          message: "Do not render HTML strings. API text is plain text; render it as React text nodes.",
        },
      ],
    },
  },
];
