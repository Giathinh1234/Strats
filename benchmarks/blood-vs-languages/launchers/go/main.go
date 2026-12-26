// Minimal stdio JSON-response launcher for process-spawn latency measurement.
package main

import (
	"io"
	"os"
)

func main() {
	input, _ := io.ReadAll(os.Stdin)
	os.Stdout.WriteString("{\"ok\":true,\"result\":2048}\n")
	if len(input) > (1 << 30) {
		os.Exit(1)
	}
}
