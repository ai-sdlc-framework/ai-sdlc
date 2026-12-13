export default {
  extends: ['@commitlint/config-conventional'],
  rules: {
    'scope-enum': [
      2,
      'always',
      [
        'reference',
        'conformance',
        'sdk',
        'sdk-typescript',
        'orchestrator',
        'mcp-advisor',
        'sdk-python',
        'sdk-go',
        'dashboard',
        'desktop-app',
        'dogfood',
        'deps',
        'ci',
        'spec',
        'docs',
        'pipeline-cli',
        'control-contract',
        'control-service',
        'hooks',
        'plugin',
      ],
    ],
    'scope-empty': [0], // allow unscoped commits
    'body-max-line-length': [0], // disable — long URLs are common
    'footer-max-line-length': [0], // disable — long URLs are common
  },
};
