"""用 Windows Restart Manager API 精确查出谁持有某个文件的句柄（修正版）。"""
import ctypes
from ctypes import wintypes
import sys


class FILETIME(ctypes.Structure):
    _fields_ = [("dwLowDateTime", wintypes.DWORD),
                ("dwHighDateTime", wintypes.DWORD)]


class RM_UNIQUE_PROCESS(ctypes.Structure):
    _fields_ = [("dwProcessId", wintypes.DWORD),
                ("ProcessStartTime", FILETIME)]


class RM_PROCESS_INFO(ctypes.Structure):
    _fields_ = [
        ("Process", RM_UNIQUE_PROCESS),
        ("strAppName", ctypes.c_wchar * 256),
        ("strServiceShortName", ctypes.c_wchar * 64),
        ("ApplicationType", wintypes.DWORD),
        ("AppStatus", wintypes.UINT),
        ("TSSessionId", wintypes.DWORD),
        ("bRestartable", wintypes.BOOL),
    ]


rstrtmgr = ctypes.WinDLL("rstrtmgr")
rstrtmgr.RmStartSession.argtypes = [ctypes.POINTER(wintypes.DWORD), wintypes.DWORD, wintypes.LPCWSTR]
rstrtmgr.RmStartSession.restype = ctypes.c_long
rstrtmgr.RmRegisterResources.argtypes = [wintypes.DWORD, wintypes.UINT, ctypes.c_void_p,
                                         wintypes.UINT, ctypes.c_void_p, wintypes.UINT, ctypes.c_void_p]
rstrtmgr.RmRegisterResources.restype = ctypes.c_long
rstrtmgr.RmGetList.argtypes = [wintypes.DWORD, ctypes.POINTER(wintypes.UINT), ctypes.POINTER(wintypes.UINT),
                                ctypes.c_void_p, ctypes.POINTER(wintypes.UINT)]
rstrtmgr.RmGetList.restype = ctypes.c_long
rstrtmgr.RmEndSession.argtypes = [wintypes.DWORD]
rstrtmgr.RmEndSession.restype = ctypes.c_long


def who_locks(path):
    session = wintypes.DWORD(0)
    # session key 长度必须恰好 <= 32 个字符
    key = "RMPack" + format(abs(hash(path)) & 0xFFFFFFFF, "08X")
    rc = rstrtmgr.RmStartSession(ctypes.byref(session), 0, key)
    if rc != 0:
        print(f"RmStartSession rc={rc}")
        return []
    try:
        arr = (ctypes.c_wchar_p * 1)(path)
        rc = rstrtmgr.RmRegisterResources(session, 1, ctypes.byref(arr), 0, None, 0, None)
        if rc != 0:
            print(f"RmRegisterResources rc={rc}")
            return []
        needed = wintypes.UINT(0)
        count = wintypes.UINT(0)
        reasons = wintypes.UINT(0)
        rc = rstrtmgr.RmGetList(session, ctypes.byref(needed), ctypes.byref(count), None,
                                ctypes.byref(reasons))
        if needed.value == 0:
            print("RestartManager 未报告占用者")
            return []
        buf = (RM_PROCESS_INFO * needed.value)()
        count = wintypes.UINT(needed.value)
        rc = rstrtmgr.RmGetList(session, ctypes.byref(needed), ctypes.byref(count),
                                ctypes.byref(buf), ctypes.byref(reasons))
        n = count.value if rc == 0 else needed.value
        return list(buf)[:n]
    finally:
        rstrtmgr.RmEndSession(session)


if __name__ == "__main__":
    holders = who_locks(sys.argv[1])
    if not holders:
        sys.exit(0)
    print(f"占用者数量: {len(holders)}")
    for h in holders:
        print(f"  PID={h.Process.dwProcessId}  应用={h.strAppName!r}  服务={h.strServiceShortName!r}  可重启={bool(h.bRestartable)}")
