import Foundation
import PDFKit
import Vision
import AppKit

struct OCRPage: Codable {
    let page: Int
    let text: String
}

struct OCRResult: Codable {
    let pageCount: Int
    let pages: [OCRPage]
}

func fail(_ message: String) -> Never {
    FileHandle.standardError.write(Data((message + "\n").utf8))
    exit(2)
}

let arguments = Array(CommandLine.arguments.dropFirst())
guard let input = arguments.first else { fail("missing_pdf_path") }
let url = URL(fileURLWithPath: input)
guard let document = PDFDocument(url: url) else { fail("invalid_pdf") }
guard document.pageCount > 0 && document.pageCount <= 60 else { fail("pdf_page_limit_exceeded") }

var pages: [OCRPage] = []
for index in 0..<document.pageCount {
    guard let page = document.page(at: index) else { continue }
    let image = page.thumbnail(of: CGSize(width: 2200, height: 2200), for: .mediaBox)
    guard let cgImage = image.cgImage(forProposedRect: nil, context: nil, hints: nil) else {
        pages.append(OCRPage(page: index + 1, text: ""))
        continue
    }
    let request = VNRecognizeTextRequest()
    request.recognitionLevel = .accurate
    request.recognitionLanguages = ["th-TH"]
    request.usesLanguageCorrection = false
    request.minimumTextHeight = 0.003
    do {
        try VNImageRequestHandler(cgImage: cgImage).perform([request])
        let lines = (request.results ?? []).compactMap { observation in
            observation.topCandidates(1).first?.string
        }
        pages.append(OCRPage(page: index + 1, text: lines.joined(separator: "\n")))
    } catch {
        pages.append(OCRPage(page: index + 1, text: ""))
    }
}
let output = OCRResult(pageCount: document.pageCount, pages: pages)
do {
    let data = try JSONEncoder().encode(output)
    FileHandle.standardOutput.write(data)
} catch {
    fail("ocr_json_encode_failed")
}
