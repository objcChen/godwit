Pod::Spec.new do |s|
  s.name                  = 'GodwitCore'
  s.version               = '1.46.0'
  s.summary               = 'Embedded Go core engine XCFramework for Godwit mobile'
  s.homepage              = 'https://godwit.email'
  s.license               = { :type => 'MIT' }
  s.author                = { 'Godwit' => 'dev@godwit.email' }
  s.source                = { :path => '.' }
  s.ios.deployment_target = '15.0'
  s.vendored_frameworks   = 'GodwitCore.xcframework'
  s.libraries             = 'resolv'
end
