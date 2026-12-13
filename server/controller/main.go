// This service is the only component trusted with the Docker socket.
// There is no listener. A request is just a fresh, empty file in /wake.
// Neither its contents nor a client-provided name is used in an API call.
package main

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"net/url"
	"os"
	"regexp"
	"strconv"
	"strings"
	"time"
)

const (
	api          = "http://docker/v1.47/containers/"
	projectLabel = "com.docker.compose.project"
	serviceLabel = "com.docker.compose.service"
	workerLabel  = "org.freegameclaimer.worker"
)

var fullID = regexp.MustCompile("^[0-9a-f]{64}$")

type container struct {
	ID, State  string
	Labels     map[string]string
	HostConfig struct{ NetworkMode string }
}

type controller struct {
	client  *http.Client
	project string
	slots   int
	dir     string
}

func (c controller) list() ([]container, error) {
	filters, err := json.Marshal(map[string][]string{"label": {projectLabel + "=" + c.project, workerLabel + "=true"}})
	if err != nil {
		return nil, err
	}
	r, err := c.client.Get(api + "json?all=1&filters=" + url.QueryEscape(string(filters)))
	if err != nil {
		return nil, err
	}
	defer r.Body.Close()
	if r.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("list: %s", r.Status)
	}
	var items []container
	err = json.NewDecoder(io.LimitReader(r.Body, 4<<20)).Decode(&items)
	return items, err
}

func (c controller) requested(slot int) bool {
	info, err := os.Lstat(c.dir + "/" + strconv.Itoa(slot))
	if err != nil || !info.Mode().IsRegular() || info.Size() != 0 {
		return false
	}
	age := time.Since(info.ModTime())
	return age >= 0 && age < 45*time.Second
}

func (c controller) tick() error {
	pending := map[string]int{}
	for i := 1; i <= c.slots; i++ {
		if c.requested(i) {
			pending["worker"+strconv.Itoa(i)] = i
		}
	}
	if len(pending) == 0 {
		return nil
	}
	items, err := c.list()
	if err != nil {
		return err
	}
	// Fail closed on duplicate services, other projects, one-off jobs or an
	// unexpected network configuration. Address by immutable container ID.
	candidates := map[string][]container{}
	for _, item := range items {
		l := item.Labels
		name := l[serviceLabel]
		if pending[name] == 0 || l[projectLabel] != c.project || l[workerLabel] != "true" ||
			!strings.EqualFold(l["com.docker.compose.oneoff"], "false") {
			continue
		}
		candidates[name] = append(candidates[name], item)
	}
	for name, group := range candidates {
		if len(group) != 1 {
			continue
		}
		item := group[0]
		if !fullID.MatchString(item.ID) || item.HostConfig.NetworkMode != "none" ||
			(item.State != "exited" && item.State != "created") || !c.requested(pending[name]) {
			continue
		}
		r, err := c.client.Post(api+item.ID+"/start", "", nil)
		if err != nil {
			return err
		}
		r.Body.Close()
		if r.StatusCode != http.StatusNoContent && r.StatusCode != http.StatusNotModified {
			return fmt.Errorf("start %s: %s", name, r.Status)
		}
		log.Printf("started %s", name)
	}
	return nil
}

func main() {
	slots, err := strconv.Atoi(os.Getenv("SLOTS"))
	project := os.Getenv("PROJECT")
	if err != nil || slots < 1 || slots > 100 || project == "" {
		log.Fatal("invalid controller configuration")
	}
	client := &http.Client{
		Timeout:       10 * time.Second,
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
		Transport: &http.Transport{DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
			return (&net.Dialer{}).DialContext(ctx, "unix", "/run/docker.sock")
		}},
	}
	c := controller{client, project, slots, "/wake"}
	if len(os.Args) == 2 && os.Args[1] == "check" {
		if _, err := c.list(); err != nil {
			log.Fatal(err)
		}
		return
	}
	for {
		if err := c.tick(); err != nil {
			log.Print(err)
			time.Sleep(time.Second)
		}
		time.Sleep(500 * time.Millisecond)
	}
}
