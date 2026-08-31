module.exports = function (api) {
    api.cache(true)
    return {
        presets: ['babel-preset-expo'],
        // react-native-worklets/plugin (NOT the old react-native-reanimated/plugin) must be
        // last in the plugins array — verified against node_modules/react-native-worklets,
        // whose plugin/index.js exports WorkletsBabelPlugin.
        plugins: ['react-native-worklets/plugin'],
    }
}
