import { describe, expect, it } from 'vitest';
import { CapacitySchema } from '../schemas/capacity.schema';
import { capacityNamed, isOnWorkspaceFloor, WORKSPACE_FLOORS, workspaceFloor } from './workspaceFloors';

describe('Workspace floors', () => {
  it('gives every capacity its own floor, with no feature twice', () => {
    for (const capacity of CapacitySchema.options) {
      const floor = WORKSPACE_FLOORS[capacity];
      expect(floor.length, capacity).toBeGreaterThan(0);
      expect(new Set(floor).size, `${capacity} lists a feature twice`).toBe(floor.length);
    }
  });

  it('keeps each role to its own tools', () => {
    expect(isOnWorkspaceFloor('teacher', 'principal')).toBe(false);
    expect(isOnWorkspaceFloor('teacher', 'tuition')).toBe(false);
    expect(isOnWorkspaceFloor('teacher', 'guardian-workspace')).toBe(false);
    expect(isOnWorkspaceFloor('principal', 'principal')).toBe(true);
    expect(isOnWorkspaceFloor('principal', 'timetable')).toBe(false);
    expect(isOnWorkspaceFloor('guardian', 'kiosk')).toBe(false);
    expect(isOnWorkspaceFloor('student', 'founder_command')).toBe(false);
    expect(isOnWorkspaceFloor('founder', 'founder_command')).toBe(true);
    expect(isOnWorkspaceFloor('developer', 'agent_lab')).toBe(true);
  });

  it('reads account names and capitalised preview names alike', () => {
    expect(capacityNamed('assistantPrincipal')).toBe('assistantPrincipal');
    expect(capacityNamed('ASSISTANTPRINCIPAL')).toBe('assistantPrincipal');
    expect(workspaceFloor('TEACHER')).toEqual(WORKSPACE_FLOORS.teacher);
  });

  it("opens a tuition capacity on its role's floor", () => {
    expect(workspaceFloor('lead_tutor')).toEqual(WORKSPACE_FLOORS.teacher);
  });

  it('offers nothing to a capacity it does not know', () => {
    expect(workspaceFloor('visitor')).toEqual([]);
  });
});
