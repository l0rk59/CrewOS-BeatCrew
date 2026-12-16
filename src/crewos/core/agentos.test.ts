import { describe, expect, it } from 'vitest';
import { canUseTool, debateAgents, planMission, proactiveSuggestions, routeAgentTask, runMission, sharedMemory, type AgentProfile } from './agentos';
import { createInitialState } from './workspace';
const profile:AgentProfile={id:'a',name:'A',role:'Prod',personality:'direct',skills:[],tools:['search','chords'],autonomy:'assisté',budgetTokens:1000,routing:'hybride'};
describe('AgentOS phase 5',()=>{
 it('permissions et approbation',()=>{expect(canUseTool(profile,'search').ok).toBe(true);expect(canUseTool(profile,'chords').ok).toBe(false);expect(canUseTool(profile,'bass',true).ok).toBe(false);});
 it('mission bornée et débat',()=>{expect(planMission('x',99).maxIterations).toBe(5);const m=runMission('beat',{...profile,tools:['*'],autonomy:'autonome borné'});expect(m.status).toBe('terminée');expect(debateAgents('x').decision).toBeTruthy();});
 it('mémoire, proactivité, routage',()=>{const s=createInitialState();expect(sharedMemory(s,'CrewOS').length).toBeGreaterThan(0);expect(proactiveSuggestions(s,'silence')).toEqual([]);expect(routeAgentTask(true,true,true).engine).toBe('local');expect(routeAgentTask(false,true,true).engine).toBe('cloud gratuit');});
});
