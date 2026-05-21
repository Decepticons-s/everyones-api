package health

import "net/http"

const healthBody = "{\"ok\":true,\"service\":\"cpa-router\"}\n"

func NewHandler() http.Handler {
	return http.HandlerFunc(func(response http.ResponseWriter, request *http.Request) {
		if request.Method != http.MethodGet {
			response.Header().Set("Allow", http.MethodGet)
			http.Error(response, http.StatusText(http.StatusMethodNotAllowed), http.StatusMethodNotAllowed)
			return
		}

		response.Header().Set("Content-Type", "application/json")
		if _, err := response.Write([]byte(healthBody)); err != nil {
			return
		}
	})
}
