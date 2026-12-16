import { describe, expect, it } from 'vitest';
import { automationDryRun, dawPack, midiLearn, pairingCode, parseDeepLink, parseVoiceCommand, redactDiagnostics, resolveConflicts, validateSdkManifest } from './platform';
import { validateBundle } from './workspace';
import { validateCrewLink } from './crewlink';
describe('phase 6 plateforme',()=>{
 it('appairage, deep links, conflits',()=>{expect(pairingCode(1)).toHaveLength(9);expect(parseDeepLink('crewos://mixcheck?id=a').ok).toBe(true);expect(parseDeepLink('javascript://x').ok).toBe(false);
  expect(resolveConflicts([{id:'a',updatedAt:1,kind:'x',payload:1}],[{id:'a',updatedAt:2,kind:'x',payload:2}]).merged[0]?.payload).toBe(2);});
 it('DAW, MIDI, automation, voix, SDK',()=>{expect(dawPack('x').plugin).toMatch(/non livré/);expect(midiLearn([144,36,100]).kind).toBe('noteOn');
  expect(automationDryRun({trigger:'release',condition:'ok',action:'snap'},'release').executed).toBe(false);
  expect(parseVoiceCommand('supprime ça').sensitive).toBe(true);expect(validateSdkManifest({id:'ok-module',permissions:[]}).ok).toBe(true);
  expect(validateSdkManifest({id:'ok-module',permissions:[],code:'evil'}).ok).toBe(false);});
 it('diagnostics expurgés et imports hostiles',()=>{expect(JSON.stringify(redactDiagnostics({apiKey:'x',ok:1}))).not.toContain('"x"');
  for(const raw of ['','{}','[]','{"format":"x"}','{"kind":"crewlink","format":99}']) {expect(validateBundle(raw).ok).toBe(false);}
  expect(validateCrewLink('{"kind":"crewlink","format":1,"app":"CrewOS","entities":{}}').ok).toBe(false);});
});
