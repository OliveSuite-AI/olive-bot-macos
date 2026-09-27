module.exports = {
  presets: [require.resolve('@react-native/babel-preset')],
  plugins: [[require.resolve('@babel/plugin-proposal-decorators'), {legacy: true}]],
};
