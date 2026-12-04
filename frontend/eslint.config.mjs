import nextVitals from 'eslint-config-next/core-web-vitals';

const config = [
  ...nextVitals,
  {
    rules: {
      // App targets React 18; disable React 19 Compiler strict rules bundled in eslint-plugin-react-hooks v7
      'react-hooks/set-state-in-effect': 'off',
      'react-hooks/purity': 'off',
      'react-hooks/refs': 'off',
      'react-hooks/immutability': 'off'
    }
  },
  {
    ignores: ['.next/**', 'node_modules/**', 'out/**']
  }
];

export default config;
