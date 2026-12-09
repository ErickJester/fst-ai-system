// Carpeta lógica de esta clase: com/ipn/mx/fst/config.
package com.ipn.mx.fst.config;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletRequestWrapper;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnExpression;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

// Opción C (aplicación de escritorio sin Docker): aquí el backend hace lo que en Docker hace nginx, porque no hay nginx.
//   - /api/...  se reenvía a la API sin el prefijo /api (la API usa /auth/login, /experiments...), igual que
//               "rewrite ^/api/(.*)$ /$1" de frontend/nginx.conf. Se hace envolviendo la petición, NO con forward:
//               un forward saltaría los filtros de Spring Security y dejaría la API sin autenticación.
//   - lo demás  (solo GET y HEAD) son los archivos de la página compilada (carpeta WEB_DIR) y, para cualquier ruta de la
//               página que no sea un archivo (/experimentos/EXP-1...), el index.html, igual que "try_files $uri /index.html".
// Solo existe si WEB_DIR tiene valor. Sin él (Docker, desarrollo) este filtro no se crea y nada cambia.
// Las cabeceras de seguridad y de caché son las de nginx.conf. El límite de subida (2048 MB) y las peticiones Range del
// video ya los resuelve el propio backend (spring.servlet.multipart.* y el controller del video).
@Component
@Order(Ordered.HIGHEST_PRECEDENCE)
@ConditionalOnExpression("!'${app.web.dir:}'.isEmpty()")
public class FiltroEscritorio extends OncePerRequestFilter {

	private final Path raiz;

	public FiltroEscritorio(@Value("${app.web.dir}") String carpeta) {
		this.raiz = Path.of(carpeta).toAbsolutePath().normalize();
	}

	@Override
	protected void doFilterInternal(HttpServletRequest peticion, HttpServletResponse respuesta, FilterChain cadena)
			throws ServletException, IOException {
		String ruta = peticion.getRequestURI();
		if (ruta.equals("/api") || ruta.startsWith("/api/")) {
			cadena.doFilter(new SinPrefijoApi(peticion, ruta.length() <= 4 ? "/" : ruta.substring(4)), respuesta);
			return;
		}
		String metodo = peticion.getMethod();
		boolean cabeza = "HEAD".equals(metodo);
		if (!"GET".equals(metodo) && !cabeza) {
			respuesta.setHeader("Allow", "GET, HEAD");
			respuesta.sendError(HttpServletResponse.SC_METHOD_NOT_ALLOWED);
			return;
		}
		servir(peticion, cabeza, respuesta);
	}

	private void servir(HttpServletRequest peticion, boolean cabeza, HttpServletResponse respuesta) throws IOException {
		String ruta = peticion.getServletPath();
		Path archivo = buscar(ruta);
		if (archivo == null) {
			String nombre = ruta.substring(ruta.lastIndexOf('/') + 1);
			// Una ruta de la página (sin extensión) vuelve al index.html; un archivo que falta (/assets/x.js) es un 404 de verdad.
			archivo = nombre.contains(".") ? null : buscar("/index.html");
			if (archivo == null) {
				respuesta.sendError(HttpServletResponse.SC_NOT_FOUND);
				return;
			}
		}
		String nombreArchivo = archivo.getFileName().toString();
		String tipo = peticion.getServletContext().getMimeType(nombreArchivo);
		respuesta.setContentType(tipo != null ? tipo : "application/octet-stream");
		respuesta.setContentLengthLong(Files.size(archivo));
		respuesta.setHeader("X-Content-Type-Options", "nosniff");
		respuesta.setHeader("X-Frame-Options", "DENY");
		respuesta.setHeader("Referrer-Policy", "same-origin");
		respuesta.setHeader("Cache-Control", ruta.startsWith("/assets/") && !nombreArchivo.equals("index.html")
				? "public, max-age=31536000, immutable" : "no-cache");
		if (!cabeza) {
			Files.copy(archivo, respuesta.getOutputStream());
		}
	}

	// El archivo de la página que corresponde a la ruta, o null si no existe o si la ruta se sale de WEB_DIR (../).
	private Path buscar(String ruta) {
		String relativa = ruta.equals("/") ? "index.html" : ruta.replaceFirst("^/+", "");
		if (relativa.indexOf('\0') >= 0) {
			return null;
		}
		Path candidato = raiz.resolve(relativa).normalize();
		return candidato.startsWith(raiz) && Files.isRegularFile(candidato) ? candidato : null;
	}

	// La misma petición, con la ruta sin /api. Sobrescribe lo que Spring Security y DispatcherServlet miran para decidir la ruta.
	private static final class SinPrefijoApi extends HttpServletRequestWrapper {

		private final String ruta;

		SinPrefijoApi(HttpServletRequest peticion, String ruta) {
			super(peticion);
			this.ruta = ruta;
		}

		@Override
		public String getRequestURI() {
			return ruta;
		}

		@Override
		public StringBuffer getRequestURL() {
			StringBuffer url = super.getRequestURL();
			int inicio = url.indexOf("/api");
			if (inicio >= 0) {
				url.delete(inicio, inicio + 4);
			}
			return url;
		}

		@Override
		public String getServletPath() {
			return ruta;
		}

		@Override
		public String getPathInfo() {
			return null;
		}
	}
}
