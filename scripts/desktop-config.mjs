// Config electron-builder (extrait testable de package-desktop.mjs).
// CI #17 : publisherName/certificateFile/certificatePassword ne sont PAS
// des clés de WindowsConfiguration (schéma electron-builder 26) mais de
// win.signtoolOptions — les mettre à plat invalidait toute la config win.
export function buildDesktopConfig({ root, app, electronVersion, platform, env }) {
  const winCert = env.WIN_CSC_LINK || env.CSC_LINK;
  const winCertPassword = env.WIN_CSC_KEY_PASSWORD || env.CSC_KEY_PASSWORD;
  const editExe = platform === 'win32' || env.BEATCREW_EDIT_EXE === '1';
  const updateUrl = env.CREWOS_UPDATE_URL;
  const icon = `${root}/build/icon.png`;
  return {
    appId: 'fr.lorenzo.crewosbeatcrew',
    productName: 'CrewOS BeatCrew',
    copyright: 'CrewOS BeatCrew',
    electronVersion,
    directories: { app, output: `${root}/release`, buildResources: `${root}/build` },
    files: ['**/*'],
    asar: true,
    win: {
      target: platform === 'win32' || env.BEATCREW_NSIS === '1'
        ? [{ target: 'nsis', arch: ['x64'] }, { target: 'portable', arch: ['x64'] }]
        : [{ target: 'portable', arch: ['x64'] }, { target: 'zip', arch: ['x64'] }],
      icon,
      signAndEditExecutable: editExe || !!winCert,
      signtoolOptions: {
        publisherName: 'Lorenzo',
        ...(winCert ? { certificateFile: winCert, ...(winCertPassword ? { certificatePassword: winCertPassword } : {}) } : {}),
      },
    },
    nsis: { oneClick: false, perMachine: false, allowToChangeInstallationDirectory: true, differentialPackage: true, artifactName: 'CrewOS-BeatCrew-Setup-${version}.exe', shortcutName: 'CrewOS BeatCrew' },
    portable: { artifactName: 'CrewOS-BeatCrew-${version}-portable.exe' },
    ...(updateUrl ? { publish: [{ provider: 'generic', url: updateUrl }] } : {}),
    linux: { target: [{ target: 'AppImage', arch: ['x64'] }], category: 'Audio', icon, artifactName: 'CrewOS-BeatCrew-${version}.AppImage' },
    mac: { target: [{ target: 'dmg' }], category: 'public.app-category.music', icon, artifactName: 'CrewOS-BeatCrew-${version}.dmg' },
  };
}
