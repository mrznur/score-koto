module.exports = {
  testEnvironment: 'node',
  roots: ['<rootDir>/src'],
  testRegex: '.*\\.test\\.ts$',
  transform: {
    '^.+\\.ts$': ['ts-jest', {
      isolatedModules: true,
      tsconfig: { module: 'commonjs', target: 'ES2022', esModuleInterop: true, rootDir: '.', ignoreDeprecations: '6.0' },
    }],
  },
};
