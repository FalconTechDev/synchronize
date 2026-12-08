package main

import (
	"embed"
	"os"

	"github.com/wailsapp/wails/v2"
	"github.com/wailsapp/wails/v2/pkg/options"
	"github.com/wailsapp/wails/v2/pkg/options/assetserver"
	"github.com/wailsapp/wails/v2/pkg/options/windows"
	wr "github.com/wailsapp/wails/v2/pkg/runtime"
)

//go:embed all:frontend/dist
var assets embed.FS

var Version = "dev"

func main() {
	app := NewApp()

	start := options.Normal
	for _, a := range os.Args[1:] {
		if a == "--minimized" {
			start = options.Minimised
		}
	}

	err := wails.Run(&options.App{
		Title:            "synchronize",
		Width:            1120,
		Height:           740,
		MinWidth:         860,
		MinHeight:        580,
		Frameless:        true,
		WindowStartState: start,
		BackgroundColour: &options.RGBA{R: 10, G: 10, B: 12, A: 255},
		AssetServer: &assetserver.Options{
			Assets: assets,
		},
		OnStartup: app.startup,
		Bind:      []any{app},
		// A second launch (Start menu, autostart) brings the open window forward
		// instead of starting a second watcher on the same repositories.
		SingleInstanceLock: &options.SingleInstanceLock{
			UniqueId: "dev.falcontech.synchronize",
			OnSecondInstanceLaunch: func(options.SecondInstanceData) {
				if app.ctx != nil {
					wr.WindowUnminimise(app.ctx)
					wr.WindowShow(app.ctx)
				}
			},
		},
		Windows: &windows.Options{
			WebviewIsTransparent: false,
			WindowIsTranslucent:  false,
			Theme:                windows.Dark,
		},
	})
	if err != nil {
		panic(err)
	}
}
