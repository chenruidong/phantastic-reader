#!/usr/bin/env python3
"""Writes Phantastic.xcodeproj. Files in App/ and Tests/Unit are picked up by Xcode by themselves; rerun only to change settings."""
import os
base = {'ALWAYS_SEARCH_USER_PATHS': 'NO', 'SWIFT_VERSION': '5.0', 'CODE_SIGN_STYLE': 'Automatic', 'SDKROOT': 'auto', 'CLANG_ENABLE_MODULES': 'YES',
        'SUPPORTED_PLATFORMS': 'iphoneos iphonesimulator macosx', 'SUPPORTS_MACCATALYST': 'NO', 'SUPPORTS_MAC_DESIGNED_FOR_IPHONE_IPAD': 'NO', 'TARGETED_DEVICE_FAMILY': '1,2',
        'IPHONEOS_DEPLOYMENT_TARGET': '18.0', 'MACOSX_DEPLOYMENT_TARGET': '15.0', 'MARKETING_VERSION': '1.0.0', 'CURRENT_PROJECT_VERSION': '1', 'ENABLE_USER_SCRIPT_SANDBOXING': 'YES'}
app = {'PRODUCT_NAME': 'Phantastic', 'PRODUCT_MODULE_NAME': 'Phantastic', 'PRODUCT_BUNDLE_IDENTIFIER': '$(BUNDLE_ID)', 'GENERATE_INFOPLIST_FILE': 'YES', 'INFOPLIST_FILE': 'Support/Info.plist',
       'INFOPLIST_KEY_CFBundleDisplayName': 'Phantastic', 'INFOPLIST_KEY_LSApplicationCategoryType': 'public.app-category.books',
       'INFOPLIST_KEY_UIApplicationSceneManifest_Generation[sdk=iphone*]': 'YES', 'INFOPLIST_KEY_UILaunchScreen_Generation[sdk=iphone*]': 'YES', 'INFOPLIST_KEY_UIApplicationSupportsIndirectInputEvents[sdk=iphone*]': 'YES',
       'INFOPLIST_KEY_UISupportedInterfaceOrientations_iPhone': 'UIInterfaceOrientationPortrait UIInterfaceOrientationLandscapeLeft UIInterfaceOrientationLandscapeRight',
       'INFOPLIST_KEY_UISupportedInterfaceOrientations_iPad': 'UIInterfaceOrientationPortrait UIInterfaceOrientationPortraitUpsideDown UIInterfaceOrientationLandscapeLeft UIInterfaceOrientationLandscapeRight',
       'ASSETCATALOG_COMPILER_APPICON_NAME': 'AppIcon', 'CODE_SIGN_ENTITLEMENTS[sdk=macosx*]': 'Support/Mac.entitlements', 'ENABLE_HARDENED_RUNTIME': 'YES',
       'LD_RUNPATH_SEARCH_PATHS[sdk=iphone*]': '$(inherited) @executable_path/Frameworks', 'LD_RUNPATH_SEARCH_PATHS[sdk=macosx*]': '$(inherited) @executable_path/../Frameworks'}
test = {'PRODUCT_NAME': 'ReaderTests', 'PRODUCT_BUNDLE_IDENTIFIER': '$(BUNDLE_ID).Tests', 'GENERATE_INFOPLIST_FILE': 'YES', 'BUNDLE_LOADER': '$(TEST_HOST)',
        'TEST_HOST[sdk=iphone*]': '$(BUILT_PRODUCTS_DIR)/Phantastic.app/Phantastic', 'TEST_HOST[sdk=macosx*]': '$(BUILT_PRODUCTS_DIR)/Phantastic.app/Contents/MacOS/Phantastic'}
# Debug builds have their own identifier, so testing never mixes with the installed app's saved copies.
dbg = {'SWIFT_OPTIMIZATION_LEVEL': '-Onone', 'SWIFT_ACTIVE_COMPILATION_CONDITIONS': 'DEBUG', 'ENABLE_TESTABILITY': 'YES', 'ONLY_ACTIVE_ARCH': 'YES'}
ids = {}
def I(n): return ids.setdefault(n, f'A1{len(ids) + 1:022X}')
q = lambda s: '"' + s.replace('"', '\\"') + '"'
out = []
def obj(n, isa, **k): out.append(f'\t\t{I(n)} = {{isa = {isa}; ' + ' '.join(f'{a} = {b};' for a, b in k.items()) + ' };')
S = lambda d: '{' + ' '.join(f'{q(a)} = {q(b)};' for a, b in d.items()) + ' }'
L = lambda *a: '(' + ', '.join(a) + ')'
def configs(n, settings, xc=False):
    for c in ('Debug', 'Release'):
        k = {'baseConfigurationReference': I('xc')} if xc else {}
        obj(f'{n}{c}', 'XCBuildConfiguration', **k, buildSettings=S({**settings, **(dbg if c == 'Debug' and xc else {}), **({'PRODUCT_BUNDLE_IDENTIFIER': settings['PRODUCT_BUNDLE_IDENTIFIER'] + '.Dev'} if c == 'Debug' and not xc else {})}), name=c)
    obj(n + 'list', 'XCConfigurationList', buildConfigurations=L(I(n + 'Debug'), I(n + 'Release')), defaultConfigurationIsVisible='0', defaultConfigurationName='Release')
SITE_FILES = ('index.html', 'style.css', 'client.js', 'art.js', 'books.js', 'plan.js', 'clear.js', 'ai.js', 'story.js', 'companion.js', 'panels.js', 'series.js', 'chat.js', 'app.js', 'hearth.svg')
obj('xc', 'PBXFileReference', lastKnownFileType='text.xcconfig', path='Config.xcconfig', sourceTree='"<group>"')
obj('appdir', 'PBXFileSystemSynchronizedRootGroup', path='App', sourceTree='"<group>"')
obj('testdir', 'PBXFileSystemSynchronizedRootGroup', path='Tests/Unit', sourceTree='"<group>"')
obj('support', 'PBXFileReference', lastKnownFileType='folder', path='Support', sourceTree='"<group>"')
for f in SITE_FILES:
    obj('site_' + f, 'PBXFileReference', name=q(f), path=q('../helper/site/' + f), sourceTree='SOURCE_ROOT')
    obj('sitebf_' + f, 'PBXBuildFile', fileRef=I('site_' + f))
obj('sitegrp', 'PBXGroup', children=L(*(I('site_' + f) for f in SITE_FILES)), name='Site', sourceTree='"<group>"')
obj('appp', 'PBXFileReference', explicitFileType='wrapper.application', path=q('Phantastic.app'), sourceTree='BUILT_PRODUCTS_DIR')
obj('testp', 'PBXFileReference', explicitFileType='wrapper.cfbundle', path='ReaderTests.xctest', sourceTree='BUILT_PRODUCTS_DIR')
obj('products', 'PBXGroup', children=L(I('appp'), I('testp')), name='Products', sourceTree='"<group>"')
obj('main', 'PBXGroup', children=L(I('xc'), I('appdir'), I('testdir'), I('support'), I('sitegrp'), I('products')), sourceTree='"<group>"')
for t in ('app', 'test'):
    for p in ('Sources', 'Frameworks', 'Resources'): obj(t + p, f'PBX{p}BuildPhase', buildActionMask='2147483647', files='()', runOnlyForDeploymentPostprocessing='0')
obj('appSite', 'PBXCopyFilesBuildPhase', buildActionMask='2147483647', dstPath='Site', dstSubfolderSpec='7', files=L(*(I('sitebf_' + f) for f in SITE_FILES)), name=q('Copy Site'), runOnlyForDeploymentPostprocessing='0')
configs('proj', base, True); configs('app', app); configs('test', test)
obj('proxy', 'PBXContainerItemProxy', containerPortal=I('project'), proxyType='1', remoteGlobalIDString=I('appt'), remoteInfo=q('Phantastic'))
obj('dep', 'PBXTargetDependency', target=I('appt'), targetProxy=I('proxy'))
for t, name, d, kind, dep, phases in (('app', 'Phantastic', 'appdir', 'application', '()', ('Sources', 'Frameworks', 'Resources', 'Site')), ('test', 'ReaderTests', 'testdir', 'bundle.unit-test', L(I('dep')), ('Sources', 'Frameworks', 'Resources'))):
    obj(t + 't', 'PBXNativeTarget', buildConfigurationList=I(t + 'list'), buildPhases=L(*(I(t + p) for p in phases)), buildRules='()', dependencies=dep,
        fileSystemSynchronizedGroups=L(I(d)), name=q(name), productName=q(name), productReference=I(t + 'p'), productType=q('com.apple.product-type.' + kind))
obj('project', 'PBXProject', buildConfigurationList=I('projlist'), developmentRegion='en', knownRegions='(en, Base)', mainGroup=I('main'), preferredProjectObjectVersion='77', productRefGroup=I('products'), projectDirPath='""', projectRoot='""', targets=L(I('appt'), I('testt')))
root = os.path.join(os.path.dirname(__file__), '..', 'Phantastic.xcodeproj'); os.makedirs(root + '/xcshareddata/xcschemes', exist_ok=True)
open(root + '/project.pbxproj', 'w').write('// !$*UTF8*$!\n{\n\tarchiveVersion = 1;\n\tclasses = {};\n\tobjectVersion = 77;\n\tobjects = {\n' + '\n'.join(out) + f'\n\t}};\n\trootObject = {I("project")};\n}}\n')
ref = lambda t, n, p: f'<BuildableReference BuildableIdentifier="primary" BlueprintIdentifier="{I(t)}" BuildableName="{p}" BlueprintName="{n}" ReferencedContainer="container:Phantastic.xcodeproj"/>'
A = ref('appt', 'Phantastic', 'Phantastic.app')
open(root + '/xcshareddata/xcschemes/Phantastic.xcscheme', 'w').write(f'''<?xml version="1.0" encoding="UTF-8"?>
<Scheme version="1.7"><BuildAction><BuildActionEntries><BuildActionEntry buildForTesting="YES" buildForRunning="YES" buildForProfiling="YES" buildForArchiving="YES" buildForAnalyzing="YES">{A}</BuildActionEntry></BuildActionEntries></BuildAction>
<TestAction buildConfiguration="Debug"><Testables><TestableReference skipped="NO">{ref('testt', 'ReaderTests', 'ReaderTests.xctest')}</TestableReference></Testables></TestAction>
<LaunchAction buildConfiguration="Debug"><BuildableProductRunnable>{A}</BuildableProductRunnable></LaunchAction></Scheme>
''')
