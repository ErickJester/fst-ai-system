package com.ipn.mx.fst.config;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import jakarta.servlet.http.HttpServletRequest;
import java.nio.file.Files;
import java.nio.file.Path;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.mock.web.MockFilterChain;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;

// El filtro de la aplicación de escritorio: reenvía /api/... sin el prefijo y sirve la página compilada.
class FiltroEscritorioTest {

	@TempDir
	Path web;

	FiltroEscritorio filtro;

	@BeforeEach
	void preparar() throws Exception {
		Files.writeString(web.resolve("index.html"), "<html>inicio</html>");
		Files.createDirectories(web.resolve("assets"));
		Files.writeString(web.resolve("assets/app.js"), "console.log(1)");
		Files.writeString(web.getParent().resolve("secreto.txt"), "no debe salir");
		filtro = new FiltroEscritorio(web.toString());
	}

	private MockHttpServletResponse pedir(String metodo, String ruta, MockFilterChain cadena) throws Exception {
		MockHttpServletRequest peticion = new MockHttpServletRequest(metodo, ruta);
		peticion.setServletPath(ruta);
		MockHttpServletResponse respuesta = new MockHttpServletResponse();
		filtro.doFilter(peticion, respuesta, cadena);
		return respuesta;
	}

	@Test
	void laApiPasaSinElPrefijoYSinTocarLaPagina() throws Exception {
		MockFilterChain cadena = new MockFilterChain();
		pedir("POST", "/api/auth/login", cadena);
		HttpServletRequest llegada = (HttpServletRequest) cadena.getRequest();
		assertNotNull(llegada);
		assertEquals("/auth/login", llegada.getRequestURI());
		assertEquals("/auth/login", llegada.getServletPath());
		assertNull(llegada.getPathInfo());
		assertTrue(llegada.getRequestURL().toString().endsWith("/auth/login"), llegada.getRequestURL().toString());
	}

	@Test
	void laRaizDaElIndex() throws Exception {
		MockFilterChain cadena = new MockFilterChain();
		MockHttpServletResponse r = pedir("GET", "/", cadena);
		assertEquals(200, r.getStatus());
		assertEquals("<html>inicio</html>", r.getContentAsString());
		assertEquals("no-cache", r.getHeader("Cache-Control"));
		assertEquals("DENY", r.getHeader("X-Frame-Options"));
		assertNull(cadena.getRequest(), "la página no debe pasar a Spring");
	}

	@Test
	void unaRutaDeLaPaginaVuelveAlIndex() throws Exception {
		MockHttpServletResponse r = pedir("GET", "/experimentos/EXP-2026-01/resultados", new MockFilterChain());
		assertEquals(200, r.getStatus());
		assertEquals("<html>inicio</html>", r.getContentAsString());
	}

	@Test
	void losArchivosDeAssetsSeGuardanEnCache() throws Exception {
		MockHttpServletResponse r = pedir("GET", "/assets/app.js", new MockFilterChain());
		assertEquals(200, r.getStatus());
		assertEquals("console.log(1)", r.getContentAsString());
		assertEquals("public, max-age=31536000, immutable", r.getHeader("Cache-Control"));
	}

	@Test
	void unArchivoQueFaltaEsUn404() throws Exception {
		assertEquals(404, pedir("GET", "/assets/no-existe.js", new MockFilterChain()).getStatus());
	}

	@Test
	void nadaSaleDeLaCarpetaDeLaPagina() throws Exception {
		assertEquals(404, pedir("GET", "/../secreto.txt", new MockFilterChain()).getStatus());
		assertEquals(404, pedir("GET", "/assets/../../secreto.txt", new MockFilterChain()).getStatus());
	}

	@Test
	void fueraDeApiSoloSeAceptaGetYHead() throws Exception {
		assertEquals(405, pedir("POST", "/auth/login", new MockFilterChain()).getStatus());
		MockHttpServletResponse cabeza = pedir("HEAD", "/", new MockFilterChain());
		assertEquals(200, cabeza.getStatus());
		assertEquals("", cabeza.getContentAsString());
	}
}
