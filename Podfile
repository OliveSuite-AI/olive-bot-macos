install! 'cocoapods', :deterministic_uuids => false
ENV['RCT_NEW_ARCH_ENABLED'] = '0'
ENV['RNLLAMA_BUILD_FROM_SOURCE'] = '1'
require_relative './node_modules/react-native-macos/scripts/react_native_pods'
platform :osx, '14.0'
project 'PocketPal.xcodeproj'

target 'PocketPal' do
  use_react_native!(
    :path => './node_modules/react-native-macos',
    :hermes_enabled => true,
    :fabric_enabled => false,
    :new_arch_enabled => false,
    :app_path => Pod::Config.instance.installation_root.to_s
  )
  pod 'LocalAIRuntimeMacOS', :path => '../src/native-macos'
  pod 'llama-rn', :path => './node_modules/llama.rn'
  pod 'WatermelonDB', :path => './node_modules/@nozbe/watermelondb'
  pod 'simdjson', :path => './node_modules/@nozbe/simdjson'
  target 'PocketPalTests' do
    inherit! :complete
  end
  post_install do |installer|
    react_native_post_install(installer, './node_modules/react-native-macos', :mac_catalyst_enabled => false)
    installer.pods_project.targets.each do |target|
      target.build_configurations.each do |config|
        config.build_settings['MACOSX_DEPLOYMENT_TARGET'] = '14.0'
        config.build_settings['CODE_SIGNING_ALLOWED'] = 'NO'
      end
    end
  end
end
