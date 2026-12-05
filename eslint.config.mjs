import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";

const eslintConfig = defineConfig([
  ...nextVitals,
  {
    rules: {
      // Catches values used before declaration, which crash the whole page at
      // runtime with "Cannot access 'x' before initialization".
      "no-use-before-define": ["error", {
        functions: false,
        classes: false,
        variables: true,
        allowNamedExports: true,
        ignoreTypeReferences: true,
      }],
    },
  },
  globalIgnores([
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
  ]),
]);

export default eslintConfig;
