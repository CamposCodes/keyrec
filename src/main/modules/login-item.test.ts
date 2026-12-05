import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ app: { setLoginItemSettings: vi.fn() } }))

const { applyLaunchAtLogin, loginItemSupported } = await import('./login-item')

describe('launch at login', () => {
  it('uses --hidden on Windows, plain on macOS, nothing on Linux', () => {
    const target = { setLoginItemSettings: vi.fn() }
    expect(applyLaunchAtLogin(true, target, 'win32')).toBe(true)
    expect(target.setLoginItemSettings).toHaveBeenLastCalledWith({
      openAtLogin: true,
      args: ['--hidden'],
    })
    applyLaunchAtLogin(false, target, 'darwin')
    expect(target.setLoginItemSettings).toHaveBeenLastCalledWith({ openAtLogin: false })
    expect(applyLaunchAtLogin(true, target, 'linux')).toBe(false)
    expect(target.setLoginItemSettings).toHaveBeenCalledTimes(2)
    expect(loginItemSupported('linux')).toBe(false)
  })
})
