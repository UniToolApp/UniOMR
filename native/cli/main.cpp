// uniomr_cli <layout.json> <image> [image ...]  -> one JSON object per image (JSON lines)
#include <uniomr/omr.hpp>

#include <chrono>
#include <fstream>
#include <iostream>
#include <iterator>

int main(int argc, char** argv) {
    if (argc < 3) {
        std::cerr << "usage: uniomr_cli <layout.json> <image> [image ...]\n";
        return 2;
    }
    try {
        std::ifstream lf(argv[1], std::ios::binary);
        if (!lf) throw std::runtime_error(std::string("cannot open ") + argv[1]);
        const auto layout = uniomr::Layout::from_json(nlohmann::json::parse(lf));
        for (int i = 2; i < argc; ++i) {
            nlohmann::json out{{"file", argv[i]}};
            const auto t0 = std::chrono::steady_clock::now();
            try {
                std::ifstream f(argv[i], std::ios::binary);
                std::vector<unsigned char> bytes((std::istreambuf_iterator<char>(f)), std::istreambuf_iterator<char>());
                out["result"] = uniomr::read_sheet(uniomr::load_gray(bytes), layout).to_json();
            } catch (const uniomr::SheetReadError& e) {
                out["error"] = {{"code", e.code()}, {"message", e.what()}};
            }
            out["ms"] = std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - t0).count();
            std::cout << out.dump() << "\n";
        }
    } catch (const std::exception& e) {
        std::cerr << "error: " << e.what() << "\n";
        return 1;
    }
}
