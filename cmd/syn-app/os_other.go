//go:build !windows

package main

import (
	"errors"
	"os/exec"
)

func hideWindow(*exec.Cmd) {}

func startWithOSEnabled() bool { return false }

func setStartWithOS(bool) error {
	return errors.New("only supported on Windows for now")
}
