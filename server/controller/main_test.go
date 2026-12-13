package main

import (
	"io"
	"net/http"
	"os"
	"strings"
	"testing"
	"time"
)

type transport func(*http.Request) (*http.Response, error)

func (f transport) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func TestWake(t *testing.T) {
	dir := t.TempDir()
	path := dir + "/1"
	id := strings.Repeat("a", 64)
	item := `{"Id":"` + id + `","State":"exited","HostConfig":{"NetworkMode":"none"},"Labels":{"com.docker.compose.project":"games","com.docker.compose.service":"worker1","com.docker.compose.oneoff":"False","org.freegameclaimer.worker":"true"}}`
	body := "[" + item + "]"
	var starts, lists int
	client := &http.Client{Transport: transport(func(r *http.Request) (*http.Response, error) {
		if r.Method == "GET" && r.URL.Path == "/v1.47/containers/json" {
			lists++
			return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(body))}, nil
		}
		if r.Method != "POST" || r.URL.String() != api+id+"/start" || r.Body != nil {
			t.Fatalf("unexpected Docker request %v", r)
		}
		starts++
		return &http.Response{StatusCode: 204, Body: http.NoBody}, nil
	})}
	c := controller{client, "games", 2, dir}
	check := func(want int) {
		t.Helper()
		if err := c.tick(); err != nil {
			t.Fatal(err)
		}
		if starts != want {
			t.Fatalf("got %d starts, want %d", starts, want)
		}
	}
	must := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	must(os.WriteFile(dir+"/3", nil, 0600))
	must(os.Symlink(dir+"/3", dir+"/2"))
	must(os.WriteFile(path, []byte("unexpected data"), 0600))
	check(0)
	must(os.WriteFile(path, nil, 0600))
	old := time.Now().Add(-time.Minute)
	must(os.Chtimes(path, old, old))
	check(0)
	if lists != 0 {
		t.Fatal("idle or invalid markers contacted Docker")
	}
	must(os.Chtimes(path, time.Now(), time.Now()))
	for _, bad := range []string{
		strings.Replace(item, "games", "other", 1),
		strings.Replace(item, "worker1", "worker2", 1),
		strings.Replace(item, "False", "True", 1),
		strings.Replace(item, "true", "false", 1),
		strings.Replace(item, "none", "bridge", 1),
		strings.Replace(item, "exited", "running", 1),
		strings.Replace(item, id, "not-an-id", 1),
		item + "," + item,
	} {
		body = "[" + bad + "]"
		check(0)
	}
	body = "[" + item + "]"
	check(1)
}
