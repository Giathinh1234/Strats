"""Asahi Linux (Linux on Apple Silicon) has no engine backend yet; setup refuses clearly and the platform checks do not
change the generic linux-aarch64 (DGX Spark CUDA) rows."""
from __future__ import annotations

import sys
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))

from strata_control import targets  # noqa: E402


def tree(files: dict[str, str]):
    return lambda path: files.get(path, "")


class AsahiDetection(unittest.TestCase):
    def test_apple_device_tree_on_linux_arm64_is_asahi(self):
        compatible = "/proc/device-tree/compatible"
        self.assertTrue(targets.apple_silicon_linux(system="Linux", machine="aarch64",
                                                   read=tree({compatible: "apple,t8103\x00apple,arm64\x00"})))
        self.assertTrue(targets.apple_silicon_linux(system="Linux", machine="arm64",
                                                   read=tree({"/proc/device-tree/model": "Apple MacBook Air"})))
        self.assertTrue(targets.apple_silicon_linux(system="Linux", machine="aarch64",
                                                   read=tree({"/proc/cpuinfo": "Hardware\t: Apple M2\n"})))

    def test_non_asahi_systems_and_generic_arm64_linux_are_not_asahi(self):
        self.assertFalse(targets.apple_silicon_linux(system="Linux", machine="aarch64", read=tree({})))
        self.assertFalse(targets.apple_silicon_linux(system="Linux", machine="x86_64",
                                                     read=tree({"/proc/device-tree/compatible": "apple,arm64"})))
        self.assertFalse(targets.apple_silicon_linux(system="Darwin", machine="arm64",
                                                     read=tree({"/proc/device-tree/compatible": "apple,arm64"})))
        self.assertFalse(targets.apple_silicon_linux(system="Linux", machine="aarch64",
                                                     read=tree({"/proc/cpuinfo": "vendor_id : ARM\n"})),
                         "a DGX Spark stays a CUDA platform")

    def test_host_only_reason_and_unchanged_linux_aarch64_matrix(self):
        with mock.patch.object(targets, "apple_silicon_linux", return_value=True):
            self.assertIn("no Strata inference engine", targets.host_only_reason() or "")
            self.assertIn("Asahi Linux", targets.host_only_reason() or "")
        with mock.patch.object(targets, "apple_silicon_linux", return_value=False):
            self.assertIsNone(targets.host_only_reason())
            self.assertIsNone(targets.host_only_launch_reason({"plan": True}))
        with mock.patch.object(targets, "apple_silicon_linux", return_value=True):
            self.assertIn("no Strata inference engine", targets.host_only_launch_reason({"plan": True}) or "")
            self.assertIsNone(targets.host_only_launch_reason({"status": True}))
            self.assertIsNone(targets.host_only_launch_reason({"list_presets": True}))
        self.assertTrue(targets.backend_supported("cuda", "linux-aarch64")[0])
        self.assertFalse(targets.backend_supported("metal", "linux-aarch64")[0])
        self.assertFalse(targets.backend_supported("cpu", "linux-aarch64")[0])


class SetupRefusal(unittest.TestCase):
    def test_setup_refuses_on_asahi_before_installing_anything(self):
        import setup
        said = []
        with mock.patch.object(targets, "apple_silicon_linux", return_value=True), \
                mock.patch.object(setup, "say", side_effect=lambda msg="": said.append(str(msg))), \
                mock.patch.object(sys, "argv", ["setup.py", "--yes"]):
            self.assertEqual(setup.main(), 2)
        self.assertTrue(any("Asahi Linux" in line and "docs/ASAHI_LINUX.md" in line for line in said), said)
