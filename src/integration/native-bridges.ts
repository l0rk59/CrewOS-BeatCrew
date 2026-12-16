// Sondes des ponts natifs CrewMesh (découverte mDNS) et CrewModel
// (runtime modèles). Aucun plugin Android/Electron correspondant n'est
// enregistré dans cette version : les sondes renvoient donc « absent »
// et l'UI le dit, au lieu de simuler une découverte ou un modèle chargé.
// Quand un plugin natif existera, il devra s'enregistrer sous ces noms
// et respecter les contrats de cluster-transport.ts / native-runtime.ts.

import { Capacitor, registerPlugin } from '@capacitor/core';
import {
  probeMdnsDiscovery,
  type CrewMeshDiscoveryBridge,
  type MdnsDiscoveryResult,
} from './cluster-transport';
import {
  probeNativeRuntimeBridge,
  type CrewModelRuntimeBridge,
  type NativeRuntimeProbe,
} from './native-runtime';

export const CREWMESH_DISCOVERY_PLUGIN = 'CrewMeshDiscovery';
export const CREWMODEL_RUNTIME_PLUGIN = 'CrewModelRuntime';

interface ElectronBridgeExtras {
  crewMeshDiscovery?: CrewMeshDiscoveryBridge;
  crewModelRuntime?: CrewModelRuntimeBridge;
}

function electronExtras(): ElectronBridgeExtras {
  if (typeof window === 'undefined') return {};
  return (window as unknown as { beatcrewNative?: ElectronBridgeExtras }).beatcrewNative ?? {};
}

function capacitorBridge<T>(pluginName: string): T | null {
  try {
    if (!Capacitor.isNativePlatform() || !Capacitor.isPluginAvailable(pluginName)) return null;
    return registerPlugin<T>(pluginName);
  } catch {
    return null;
  }
}

export function crewMeshDiscoveryBridge(): CrewMeshDiscoveryBridge | null {
  return electronExtras().crewMeshDiscovery
    ?? capacitorBridge<CrewMeshDiscoveryBridge>(CREWMESH_DISCOVERY_PLUGIN);
}

export function crewModelRuntimeBridge(): CrewModelRuntimeBridge | null {
  return electronExtras().crewModelRuntime
    ?? capacitorBridge<CrewModelRuntimeBridge>(CREWMODEL_RUNTIME_PLUGIN);
}

export function discoverCrewMeshPeers(timeoutMs?: number): Promise<MdnsDiscoveryResult> {
  return probeMdnsDiscovery(crewMeshDiscoveryBridge(), timeoutMs);
}

export function probeCrewModelRuntime(): Promise<NativeRuntimeProbe> {
  return probeNativeRuntimeBridge(crewModelRuntimeBridge());
}
