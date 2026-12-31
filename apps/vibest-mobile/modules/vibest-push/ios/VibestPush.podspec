Pod::Spec.new do |s|
  s.name           = 'VibestPush'
  s.version        = '0.0.1'
  s.summary        = 'Shared push encryption key for Vibest notifications'
  s.license        = 'Apache-2.0'
  s.author         = 'Vibest'
  s.homepage       = 'https://github.com/vibest-dev/vibest'
  s.platforms      = { :ios => '17.5' }
  s.swift_version  = '5.9'
  s.source         = { git: 'https://github.com/vibest-dev/vibest.git' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'

  s.source_files = '*.swift'
  s.frameworks = 'Security', 'CryptoKit', 'AuthenticationServices'
end
