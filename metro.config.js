const path = require('node:path');
const {getDefaultConfig, mergeConfig} = require('@react-native/metro-config');
const root = path.resolve(__dirname, '..');
module.exports = mergeConfig(getDefaultConfig(__dirname), {
  projectRoot: __dirname,
  watchFolders: [path.join(root, 'src')],
  resolver: {
    platforms: ['macos', 'native'],
    nodeModulesPaths: [path.join(__dirname, 'node_modules')],
    disableHierarchicalLookup: true,
    resolveRequest(context, name, platform) {
      if (name === 'react-native' || name.startsWith('react-native/')) {
        name = name.replace(/^react-native/, 'react-native-macos');
      }
      return context.resolveRequest(context, name, platform);
    },
  },
});
