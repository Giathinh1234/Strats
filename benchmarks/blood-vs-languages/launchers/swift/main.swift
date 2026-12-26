// Minimal stdio JSON-response launcher for process-spawn latency measurement.
import Foundation

let input = FileHandle.standardInput.readDataToEndOfFile()
FileHandle.standardOutput.write(Data("{\"ok\":true,\"result\":2048}\n".utf8))
if input.count > (1 << 30) {
    exit(1)
}
