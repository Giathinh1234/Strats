// Minimal stdio JSON-response launcher for process-spawn latency measurement.
#include <iostream>
#include <iterator>
#include <string>

int main() {
    std::ios::sync_with_stdio(false);
    std::cin.tie(nullptr);
    std::string input((std::istreambuf_iterator<char>(std::cin)), std::istreambuf_iterator<char>());
    std::cout << "{\"ok\":true,\"result\":2048}\n";
    return input.size() > (1ULL << 30) ? 1 : 0;
}
