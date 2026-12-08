package main

import (
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"

	"github.com/FalconTechDev/synchronize/internal/syn"
	wr "github.com/wailsapp/wails/v2/pkg/runtime"
)

// Prefs are the GUI's own settings, kept apart from syn's config so the CLI
// never has to know about them.
type Prefs struct {
	WatchOnLaunch bool `json:"watchOnLaunch"`
	StartWithOS   bool `json:"startWithOS"`
}

func prefsPath() string { return filepath.Join(syn.Home(), "app-prefs.json") }

func loadPrefs() Prefs {
	var p Prefs
	if b, err := os.ReadFile(prefsPath()); err == nil {
		_ = json.Unmarshal(b, &p)
	}
	p.StartWithOS = startWithOSEnabled()
	return p
}

func (a *App) GetPrefs() Prefs { return loadPrefs() }

func (a *App) SetPrefs(p Prefs) error {
	if p.StartWithOS != startWithOSEnabled() {
		if err := setStartWithOS(p.StartWithOS); err != nil {
			return fmt.Errorf("start with system: %w", err)
		}
	}
	b, _ := json.MarshalIndent(p, "", "  ")
	_ = os.MkdirAll(syn.Home(), 0o755)
	return os.WriteFile(prefsPath(), b, 0o644)
}

// IsWatching lets the page ask after a reload instead of guessing.
func (a *App) IsWatching() bool {
	a.mu.Lock()
	defer a.mu.Unlock()
	return a.watching
}

// RevealFolder opens the folder in the system file manager. BrowserOpenURL
// refuses file:// links, so this goes straight to the OS.
func (a *App) RevealFolder(path string) error {
	if _, err := os.Stat(path); err != nil {
		return fmt.Errorf("folder not found: %s", path)
	}
	var cmd *exec.Cmd
	switch runtime.GOOS {
	case "windows":
		cmd = exec.Command("explorer", path)
	case "darwin":
		cmd = exec.Command("open", path)
	default:
		cmd = exec.Command("xdg-open", path)
	}
	return cmd.Start()
}

// OpenTerminal starts a shell in the repository folder.
func (a *App) OpenTerminal(path string) error {
	if _, err := os.Stat(path); err != nil {
		return fmt.Errorf("folder not found: %s", path)
	}
	var cmd *exec.Cmd
	switch runtime.GOOS {
	case "windows":
		if wt, err := exec.LookPath("wt"); err == nil {
			cmd = exec.Command(wt, "-d", path)
		} else {
			cmd = exec.Command("cmd", "/c", "start", "powershell", "-NoExit", "-Command", "Set-Location -LiteralPath '"+path+"'")
		}
	case "darwin":
		cmd = exec.Command("open", "-a", "Terminal", path)
	default:
		cmd = exec.Command("x-terminal-emulator")
		cmd.Dir = path
	}
	return cmd.Start()
}

// OpenInEditor opens the folder in VS Code when it is installed.
func (a *App) OpenInEditor(path string) error {
	code, err := exec.LookPath("code")
	if err != nil {
		return fmt.Errorf("VS Code (the `code` command) is not on PATH")
	}
	cmd := exec.Command(code, path)
	hideWindow(cmd)
	return cmd.Start()
}

func (a *App) HasEditor() bool {
	_, err := exec.LookPath("code")
	return err == nil
}

// Relocate points a registered repository at a new folder, for when it was
// moved on disk.
func (a *App) Relocate(name string) (string, error) {
	dir, err := wr.OpenDirectoryDialog(a.ctx, wr.OpenDialogOptions{Title: "Where is " + name + " now?"})
	if err != nil || dir == "" {
		return "", err
	}
	if !syn.IsRepo(dir) {
		return "", fmt.Errorf("%s is not a git repository", dir)
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	r := a.cfg.Find(name)
	if r == nil {
		return "", fmt.Errorf("repo %q is not registered", name)
	}
	r.Path = dir
	return dir, a.cfg.Save()
}
