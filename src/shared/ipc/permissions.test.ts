import { describe, expect, expectTypeOf, it } from 'vitest'
import { buildRegistry, checkSamples, expectedApiKeys, type KeyrecApi } from './core'
import * as permissionsDomain from './permissions'
import {
  contract,
  PERMISSION_ACTIONS,
  PERMISSION_KINDS,
  PERMISSION_NOTES,
  PERMISSION_PLATFORMS,
  PERMISSION_STATUSES,
  permissionKindSchema,
  permissionRequestResultSchema,
  permissionsSnapshotSchema,
  REQUEST_OUTCOMES,
  type PermissionKind,
  type PermissionRequestResult,
  type PermissionsSnapshot,
} from './permissions'

// The `permissions` IPC domain (ARCH-14). The generic contract suite (TEST-05) will check every
// domain; this is the check for this one, with the checker that ARCH-06 ships.

const registry = buildRegistry({ './permissions.ts': contract })

const granted: PermissionsSnapshot = {
  platform: 'darwin',
  microphone: { status: 'granted', action: 'none' },
  screen: { status: 'granted', action: 'none' },
  relaunchRequired: false,
  notes: [],
}

describe('the permissions IPC domain', () => {
  it('has samples that its schemas accept and reject as declared', () => {
    expect(checkSamples({ './permissions.ts': permissionsDomain })).toEqual([])
  })

  it('declares the channels the Permissions view and the recording machine need', () => {
    expect([...registry.invoke.keys()]).toEqual([
      'permissions.status',
      'permissions.request',
      'permissions.openSettings',
      'permissions.startPolling',
      'permissions.stopPolling',
      'permissions.relaunch',
    ])
    expect([...registry.events.keys()]).toEqual(['permissions.changed'])
  })

  it('exposes window.keyrec.permissions with exactly those methods and one listener', () => {
    expect(expectedApiKeys(registry)).toEqual({
      permissions: [
        'onChanged',
        'openSettings',
        'relaunch',
        'request',
        'startPolling',
        'status',
        'stopPolling',
      ],
    })
  })

  it('types the preload API from the contract', () => {
    type Api = KeyrecApi['permissions']
    expectTypeOf<Api['request']>().parameter(0).toEqualTypeOf<{ kind: PermissionKind }>()
    expectTypeOf<Api['request']>().returns.resolves.toEqualTypeOf<PermissionRequestResult>()
    expectTypeOf<Api['openSettings']>().returns.resolves.toEqualTypeOf<{ opened: boolean }>()
    expectTypeOf<Api['status']>().returns.resolves.toEqualTypeOf<PermissionsSnapshot>()
    expectTypeOf<Api['startPolling']>().returns.resolves.toEqualTypeOf<PermissionsSnapshot>()
    expectTypeOf<Api['onChanged']>()
      .parameter(0)
      .toEqualTypeOf<(next: PermissionsSnapshot) => void>()
    expectTypeOf<Api['onChanged']>().returns.toEqualTypeOf<() => void>()
  })
})

describe('the vocabulary', () => {
  it('names the two permissions KEYREC needs, and nothing else', () => {
    expect(PERMISSION_KINDS).toEqual(['microphone', 'screen'])
  })

  it("keeps Electron's four words for a status and adds `unknown`", () => {
    expect(PERMISSION_STATUSES).toEqual([
      'granted',
      'denied',
      'not-determined',
      'restricted',
      'unknown',
    ])
  })

  it('has three actions, three platforms, one note and four outcomes', () => {
    expect(PERMISSION_ACTIONS).toEqual(['none', 'prompt', 'settings'])
    expect(PERMISSION_PLATFORMS).toEqual(['darwin', 'win32', 'linux'])
    expect(PERMISSION_NOTES).toEqual(['pipewire-portal'])
    expect(REQUEST_OUTCOMES).toEqual(['granted', 'denied', 'settings-opened', 'unavailable'])
  })
})

describe('the schemas', () => {
  it('lets a request name a permission and nothing that main could open', () => {
    const request = registry.invoke.get('permissions.request')?.request
    expect(request?.safeParse({ kind: 'screen' }).success).toBe(true)
    // The renderer never chooses a URL or a settings pane: main owns those.
    expect(request?.safeParse({ kind: 'screen', url: 'https://evil.test' }).success).toBe(false)
    expect(request?.safeParse({ kind: 'screen', pane: 'Privacy_Camera' }).success).toBe(false)
    expect(request?.safeParse({ url: 'ms-settings:privacy-webcam' }).success).toBe(false)
    expect(permissionKindSchema.safeParse('camera').success).toBe(false)
  })

  it('refuses a snapshot with an unknown key, a wrong word or a missing part', () => {
    expect(permissionsSnapshotSchema.safeParse(granted).success).toBe(true)
    expect(permissionsSnapshotSchema.safeParse({ ...granted, extra: 1 }).success).toBe(false)
    expect(permissionsSnapshotSchema.safeParse({ ...granted, platform: 'freebsd' }).success).toBe(
      false,
    )
    const incomplete = {
      platform: granted.platform,
      microphone: granted.microphone,
      screen: granted.screen,
      notes: granted.notes,
    }
    expect(permissionsSnapshotSchema.safeParse(incomplete).success).toBe(false)
    expect(
      permissionsSnapshotSchema.safeParse({
        ...granted,
        screen: { status: 'granted', action: 'none', note: 'x' },
      }).success,
    ).toBe(false)
  })

  it('wraps a snapshot in a request result with one of four outcomes', () => {
    for (const outcome of REQUEST_OUTCOMES) {
      expect(permissionRequestResultSchema.safeParse({ outcome, snapshot: granted }).success).toBe(
        true,
      )
    }
    expect(
      permissionRequestResultSchema.safeParse({ outcome: 'opened', snapshot: granted }).success,
    ).toBe(false)
    expect(permissionRequestResultSchema.safeParse({ outcome: 'granted' }).success).toBe(false)
  })

  it('answers the no-argument channels with a snapshot or nothing', () => {
    const response = (channel: string): { safeParse: (value: unknown) => { success: boolean } } => {
      const info = registry.invoke.get(channel)
      if (info === undefined) throw new Error(`no such channel: ${channel}`)
      return info.response
    }
    expect(response('permissions.status').safeParse(granted).success).toBe(true)
    expect(response('permissions.startPolling').safeParse(granted).success).toBe(true)
    expect(response('permissions.stopPolling').safeParse(undefined).success).toBe(true)
    expect(response('permissions.stopPolling').safeParse(granted).success).toBe(false)
    expect(response('permissions.relaunch').safeParse(undefined).success).toBe(true)
    expect(response('permissions.openSettings').safeParse({ opened: false }).success).toBe(true)
    expect(response('permissions.openSettings').safeParse(true).success).toBe(false)
  })
})
