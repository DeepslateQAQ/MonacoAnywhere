package session

import (
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"strings"
)

// Only the workspace format style is writable through this endpoint: the
// client repins clangd's indentation, nothing else on disk.
const (
	maxWriteBytes = 64 * 1024
	writeFileName = ".clang-format"
)

type writeFileRequest struct {
	Path string `json:"path"`
	Text string `json:"text"`
}

func (s *Server) handleWriteFile(writer http.ResponseWriter, request *http.Request) {
	s.setCORS(writer)
	if request.Method == http.MethodOptions {
		writer.WriteHeader(http.StatusNoContent)
		return
	}
	if request.Method != http.MethodPost {
		http.Error(writer, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	if status := s.authorize(request); status != 0 {
		http.Error(writer, http.StatusText(status), status)
		return
	}
	var payload writeFileRequest
	if err := json.NewDecoder(http.MaxBytesReader(writer, request.Body, maxWriteBytes)).Decode(&payload); err != nil {
		http.Error(writer, "invalid request", http.StatusBadRequest)
		return
	}
	if len(payload.Text) > maxWriteBytes {
		http.Error(writer, "file is too large", http.StatusRequestEntityTooLarge)
		return
	}
	disk, virtual := s.virtualToDisk(payload.Path)
	if !virtual {
		http.Error(writer, "path is not allowed", http.StatusForbidden)
		return
	}
	clean := filepath.Clean(disk)
	if clean != s.tempDir && !strings.HasPrefix(clean, s.tempDir+string(filepath.Separator)) {
		http.Error(writer, "path is not allowed", http.StatusForbidden)
		return
	}
	if filepath.Base(clean) != writeFileName {
		http.Error(writer, "path is not allowed", http.StatusForbidden)
		return
	}
	if err := os.MkdirAll(filepath.Dir(clean), 0o700); err != nil {
		http.Error(writer, "could not create directory", http.StatusInternalServerError)
		return
	}
	if err := os.WriteFile(clean, []byte(payload.Text), 0o600); err != nil {
		http.Error(writer, "could not write file", http.StatusInternalServerError)
		return
	}
	writer.WriteHeader(http.StatusNoContent)
}
