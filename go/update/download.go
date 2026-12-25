package update

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"unicode"
	"unicode/utf8"
)

type DownloadProgress struct {
	DownloadedBytes uint64
	TotalBytes      uint64
}

type DownloadedFile struct {
	Path   string
	Bytes  uint64
	SHA256 string
}

type ChecksumEntry struct {
	Hash string
	Name string
}

func FormatMegabytes(bytes uint64) string {
	return strconv.FormatFloat(float64(bytes)/1_000_000.0, 'f', 1, 64) + " MB"
}

func SHA256Bytes(data []byte) string {
	sum := sha256.Sum256(data)
	return hex.EncodeToString(sum[:])
}

func SHA256File(path string) (string, error) {
	file, err := os.Open(path)
	if err != nil {
		return "", ioError(err)
	}
	defer file.Close()
	hasher := sha256.New()
	if _, err := io.CopyBuffer(hasher, file, make([]byte, 32*1024)); err != nil {
		return "", ioError(err)
	}
	return hex.EncodeToString(hasher.Sum(nil)), nil
}

func ParseChecksums(content string) ([]ChecksumEntry, error) {
	var entries []ChecksumEntry
	for _, raw := range strings.Split(content, "\n") {
		line := strings.TrimSpace(raw)
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		hash, rest := line, ""
		if index := strings.IndexFunc(line, unicode.IsSpace); index >= 0 {
			_, width := utf8.DecodeRuneInString(line[index:])
			hash, rest = line[:index], line[index+width:]
		}
		if !isSHA256Hex(hash) {
			return nil, &Error{Kind: KindInvalidChecksumFormat, Message: line}
		}
		name := strings.TrimSpace(rest)
		name = strings.TrimPrefix(name, "*")
		entries = append(entries, ChecksumEntry{Hash: strings.ToLower(hash), Name: name})
	}
	if len(entries) == 0 {
		return nil, &Error{Kind: KindInvalidChecksumFormat, Message: "empty checksum file"}
	}
	return entries, nil
}

func FindExpectedChecksum(content, assetName, url string) (string, error) {
	entries, err := ParseChecksums(content)
	if err != nil {
		return "", err
	}
	if len(entries) == 1 && entries[0].Name == "" {
		return entries[0].Hash, nil
	}
	for _, entry := range entries {
		if entry.Name == "" {
			continue
		}
		if entry.Name == assetName || fileName(entry.Name) == assetName {
			return entry.Hash, nil
		}
	}
	return "", &Error{Kind: KindChecksumMissing, Asset: assetName, URL: url}
}

func fileName(path string) string {
	trimmed := strings.TrimRight(path, "/")
	name := trimmed[strings.LastIndex(trimmed, "/")+1:]
	if name == ".." || name == "." {
		return ""
	}
	return name
}

func VerifySHA256(actualHex, expectedHex, assetName string) error {
	actual := strings.ToLower(strings.TrimSpace(actualHex))
	expected := strings.ToLower(strings.TrimSpace(expectedHex))
	if !isSHA256Hex(expected) {
		return &Error{Kind: KindInvalidChecksumFormat, Message: expected}
	}
	if actual != expected {
		return &Error{Kind: KindChecksumMismatch, Asset: assetName, Expected: expected, Actual: actual}
	}
	return nil
}

func FetchExpectedChecksum(client *http.Client, checksumURL, assetName string) (string, error) {
	ctx, cancel := context.WithTimeout(context.Background(), DefaultHTTPTimeout)
	defer cancel()
	resp, err := send(ctx, client, checksumURL)
	if err != nil {
		return "", err
	}
	if resp.StatusCode == http.StatusNotFound {
		resp.Body.Close()
		return "", &Error{Kind: KindChecksumMissing, Asset: assetName, URL: checksumURL}
	}
	if !isSuccess(resp.StatusCode) {
		resp.Body.Close()
		return "", httpError(checksumURL, "HTTP "+statusText(resp.StatusCode))
	}
	body, err := readText(resp, checksumURL)
	if err != nil {
		return "", err
	}
	return FindExpectedChecksum(body, assetName, checksumURL)
}

func DownloadFile(client *http.Client, url, dest string, onProgress func(DownloadProgress)) (DownloadedFile, error) {
	resp, err := getOK(context.Background(), client, url)
	if err != nil {
		return DownloadedFile{}, err
	}
	defer resp.Body.Close()
	total := contentLength(resp)
	if parent := filepath.Dir(dest); parent != "" {
		if err := os.MkdirAll(parent, 0o777); err != nil {
			return DownloadedFile{}, ioError(err)
		}
	}
	downloaded, err := streamToFile(resp.Body, url, dest, total, onProgress)
	if err != nil {
		_ = os.Remove(dest)
		return DownloadedFile{}, err
	}
	return downloaded, nil
}

func contentLength(resp *http.Response) uint64 {
	if encodings := resp.Header.Values("Content-Encoding"); len(encodings) > 0 && !strings.EqualFold(encodings[0], "identity") {
		return 0
	}
	lengths := resp.Header.Values("Content-Length")
	if len(lengths) == 0 {
		return 0
	}
	total, err := strconv.ParseUint(lengths[0], 10, 64)
	if err != nil {
		return 0
	}
	return total
}

func streamToFile(body io.Reader, url, dest string, total uint64, onProgress func(DownloadProgress)) (DownloadedFile, error) {
	file, err := os.Create(dest)
	if err != nil {
		return DownloadedFile{}, ioError(err)
	}
	defer file.Close()
	hasher := sha256.New()
	var downloaded uint64
	onProgress(DownloadProgress{TotalBytes: total})
	buffer := make([]byte, 64*1024)
	for {
		n, readErr := body.Read(buffer)
		if n > 0 {
			if _, err := file.Write(buffer[:n]); err != nil {
				return DownloadedFile{}, ioError(err)
			}
			hasher.Write(buffer[:n])
			downloaded += uint64(n)
			onProgress(DownloadProgress{DownloadedBytes: downloaded, TotalBytes: total})
		}
		if readErr == io.EOF {
			break
		}
		if readErr != nil {
			return DownloadedFile{}, httpError(url, "error decoding response body")
		}
	}
	return DownloadedFile{Path: dest, Bytes: downloaded, SHA256: hex.EncodeToString(hasher.Sum(nil))}, nil
}

func DownloadAndVerify(client *http.Client, archiveURL, checksumURL, assetName, dest string, onProgress func(DownloadProgress)) (DownloadedFile, error) {
	expected, err := FetchExpectedChecksum(client, checksumURL, assetName)
	if err != nil {
		return DownloadedFile{}, err
	}
	downloaded, err := DownloadFile(client, archiveURL, dest, onProgress)
	if err != nil {
		return DownloadedFile{}, err
	}
	if err := VerifySHA256(downloaded.SHA256, expected, assetName); err != nil {
		_ = os.Remove(dest)
		return DownloadedFile{}, err
	}
	return downloaded, nil
}

func isSHA256Hex(value string) bool {
	if len(value) != 64 {
		return false
	}
	_, err := hex.DecodeString(value)
	return err == nil
}
