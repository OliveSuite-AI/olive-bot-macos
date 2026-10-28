Pod::Spec.new do |s|
  s.name = 'LocalAIRuntimeMacOS'
  s.version = '1.0.0'
  s.summary = 'Olive macOS audio runtime'
  s.homepage = 'https://github.com/OliveSuite-AI/olive-bot-macos'
  s.license = { :type => 'MIT', :file => '../../LICENSE' }
  s.author = 'PocketPal AI contributors'
  s.source = { :git => 'https://github.com/OliveSuite-AI/olive-bot-macos.git' }
  s.platform = :osx, '14.0'
  s.source_files = '*.{h,mm}'
  s.requires_arc = true
  s.dependency 'React-Core'
  s.frameworks = 'AudioToolbox', 'AVFoundation', 'Accelerate', 'Metal', 'MetalKit'
  s.libraries = 'c++'
  s.pod_target_xcconfig = {
    'CLANG_CXX_LANGUAGE_STANDARD' => 'c++20',
    'HEADER_SEARCH_PATHS' => '$(inherited) "$(PODS_TARGET_SRCROOT)/../../vendor/omnivoice/src"'
  }
end
