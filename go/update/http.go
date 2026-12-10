package update

import (
	"context"
	"io"
	"net"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"
)

const userAgent = "vibest-update/0.1.0"

type headerTransport struct {
	base http.RoundTripper
}

func (t headerTransport) RoundTrip(req *http.Request) (*http.Response, error) {
	req = req.Clone(req.Context())
	if req.Header.Get("User-Agent") == "" {
		req.Header.Set("User-Agent", userAgent)
	}
	if req.Header.Get("Accept") == "" {
		req.Header.Set("Accept", "*/*")
	}
	return t.base.RoundTrip(req)
}

type readTimeoutConn struct {
	net.Conn
	timeout time.Duration
}

func (c *readTimeoutConn) Read(p []byte) (int, error) {
	if err := c.Conn.SetReadDeadline(time.Now().Add(c.timeout)); err != nil {
		return 0, err
	}
	return c.Conn.Read(p)
}

func BuildHTTPClient(timeout time.Duration) *http.Client {
	dialer := &net.Dialer{Timeout: timeout}
	transport := &http.Transport{
		Proxy: proxyFromEnvironment,
		DialContext: func(ctx context.Context, network, address string) (net.Conn, error) {
			conn, err := dialer.DialContext(ctx, network, address)
			if err != nil {
				return nil, err
			}
			return &readTimeoutConn{Conn: conn, timeout: timeout}, nil
		},
		ForceAttemptHTTP2:   true,
		DisableCompression:  true,
		TLSHandshakeTimeout: timeout,
		IdleConnTimeout:     90 * time.Second,
	}
	transport.RegisterProtocol("file", http.NewFileTransport(http.Dir("/")))
	return &http.Client{Transport: headerTransport{base: transport}}
}

func urlText(u *url.URL) string {
	shown := *u
	shown.Host = strings.ToLower(shown.Host)
	port := shown.Port()
	if (shown.Scheme == "http" && port == "80") || (shown.Scheme == "https" && port == "443") {
		shown.Host = strings.TrimSuffix(shown.Host, ":"+port)
	}
	if shown.Path == "" && shown.Opaque == "" {
		shown.Path = "/"
	}
	return shown.String()
}

func statusText(code int) string {
	reason, ok := map[int]string{
		203: "Non Authoritative Information",
		413: "Payload Too Large",
		414: "URI Too Long",
		416: "Range Not Satisfiable",
	}[code]
	if !ok {
		reason = http.StatusText(code)
	}
	if reason == "" {
		reason = "<unknown status code>"
	}
	return strconv.Itoa(code) + " " + reason
}

func send(ctx context.Context, client *http.Client, rawURL string) (*http.Response, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, rawURL, nil)
	local := req != nil && req.URL.Scheme == "file"
	if err != nil || (req.URL.Host == "" && !local) {
		return nil, httpError(rawURL, "builder error")
	}
	if req.URL.Scheme != "http" && req.URL.Scheme != "https" && !local {
		return nil, httpError(rawURL, "builder error for url ("+urlText(req.URL)+")")
	}
	resp, err := client.Do(req)
	if err != nil {
		kind := "error sending request"
		if strings.Contains(err.Error(), "stopped after") {
			kind = "error following redirect"
		}
		return nil, httpError(rawURL, kind+" for url ("+urlText(req.URL)+")")
	}
	return resp, nil
}

func isSuccess(code int) bool {
	return code >= 200 && code < 300
}

func getOK(ctx context.Context, client *http.Client, rawURL string) (*http.Response, error) {
	resp, err := send(ctx, client, rawURL)
	if err != nil {
		return nil, err
	}
	if resp.StatusCode == http.StatusNotFound {
		resp.Body.Close()
		return nil, httpError(rawURL, "no vibest release is published there yet")
	}
	if !isSuccess(resp.StatusCode) {
		resp.Body.Close()
		return nil, httpError(rawURL, "HTTP "+statusText(resp.StatusCode))
	}
	return resp, nil
}

func readText(resp *http.Response, rawURL string) (string, error) {
	defer resp.Body.Close()
	body, err := io.ReadAll(resp.Body)
	if err != nil {
		return "", httpError(rawURL, "error decoding response body for url ("+urlText(resp.Request.URL)+")")
	}
	return lossy(body), nil
}

func fetchText(client *http.Client, rawURL string, timeout time.Duration) (string, error) {
	ctx, cancel := context.WithTimeout(context.Background(), timeout)
	defer cancel()
	resp, err := getOK(ctx, client, rawURL)
	if err != nil {
		return "", err
	}
	return readText(resp, rawURL)
}
