package session

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
)

func TestHandleWriteFileWritesOnlyTheWorkspaceStyle(t *testing.T) {
	tempDir := t.TempDir()
	server := &Server{tempDir: tempDir, token: "test-token", extensionID: "abcdefghijklmnop"}

	post := func(path, text string) int {
		body, err := json.Marshal(writeFileRequest{Path: path, Text: text})
		if err != nil {
			t.Fatalf("marshal: %v", err)
		}
		request := httptest.NewRequest(http.MethodPost, "/ma/writeFile", bytes.NewReader(body))
		request.Header.Set("Authorization", "Bearer test-token")
		request.Header.Set("Origin", "chrome-extension://abcdefghijklmnop")
		response := httptest.NewRecorder()
		server.handleWriteFile(response, request)
		return response.Code
	}

	if status := post("/workspace/ma-1/.clang-format", "IndentWidth: 6\n"); status != http.StatusNoContent {
		t.Fatalf("workspace style write = %d, want %d", status, http.StatusNoContent)
	}
	written, err := os.ReadFile(filepath.Join(tempDir, "ma-1", ".clang-format"))
	if err != nil {
		t.Fatalf("read written style: %v", err)
	}
	if string(written) != "IndentWidth: 6\n" {
		t.Fatalf("written style = %q", string(written))
	}

	// Only the style file inside the sandbox is writable.
	for _, path := range []string{
		"/workspace/ma-1/notes.txt",
		"/workspace/../outside.txt",
		"/etc/passwd",
		"/workspace/ma-1/.clang-format.bak",
	} {
		if status := post(path, "x"); status != http.StatusForbidden {
			t.Fatalf("write %q = %d, want %d", path, status, http.StatusForbidden)
		}
	}

	// Unknown tokens are refused before any file is touched.
	body, _ := json.Marshal(writeFileRequest{Path: "/workspace/ma-1/.clang-format", Text: "x"})
	request := httptest.NewRequest(http.MethodPost, "/ma/writeFile", bytes.NewReader(body))
	request.Header.Set("Authorization", "Bearer wrong")
	request.Header.Set("Origin", "chrome-extension://abcdefghijklmnop")
	response := httptest.NewRecorder()
	server.handleWriteFile(response, request)
	if response.Code != http.StatusUnauthorized {
		t.Fatalf("unauthorized write = %d, want %d", response.Code, http.StatusUnauthorized)
	}
}
