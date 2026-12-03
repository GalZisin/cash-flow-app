import { of } from 'rxjs';
import { unsavedChangesGuard, HasUnsavedChanges } from './unsaved-changes.guard';

describe('unsavedChangesGuard', () => {
  const dummyRoute = {} as any;
  const dummyState = {} as any;

  it('allows navigation when component allows deactivation', () => {
    const comp: HasUnsavedChanges = { canDeactivate: () => true };
    expect(unsavedChangesGuard(comp, dummyRoute, dummyState, dummyState)).toBeTrue();
  });

  it('blocks navigation when component rejects deactivation', () => {
    const comp: HasUnsavedChanges = { canDeactivate: () => false };
    expect(unsavedChangesGuard(comp, dummyRoute, dummyState, dummyState)).toBeFalse();
  });

  it('supports observable confirmation results', (done) => {
    const comp: HasUnsavedChanges = { canDeactivate: () => of(true) };
    const result = unsavedChangesGuard(comp, dummyRoute, dummyState, dummyState) as any;
    result.subscribe((allowed: boolean) => {
      expect(allowed).toBeTrue();
      done();
    });
  });
});
