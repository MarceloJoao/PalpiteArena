package br.edu.arenapro.resources;

import br.edu.arenapro.domain.Bolao;
import br.edu.arenapro.domain.CarteiraCasa;
import br.edu.arenapro.domain.DesafioX1;
import br.edu.arenapro.domain.NotificadorPalpite;
import br.edu.arenapro.domain.OpcaoDesafio;
import br.edu.arenapro.domain.Palpite;
import br.edu.arenapro.domain.Partida;
import br.edu.arenapro.domain.StatusPartida;
import br.edu.arenapro.domain.Time;
import br.edu.arenapro.domain.Usuario;
import br.edu.arenapro.repository.BolaoRepository;
import br.edu.arenapro.repository.CarteiraCasaRepository;
import br.edu.arenapro.repository.DesafioRepository;
import br.edu.arenapro.repository.PalpiteRepository;
import br.edu.arenapro.repository.PartidaRepository;
import br.edu.arenapro.repository.TimeRepository;
import br.edu.arenapro.resources.dto.PartidaRequest;
import br.edu.arenapro.resources.erro.RecursoNaoEncontradoException;
import br.edu.arenapro.resources.erro.RegraNegocioException;
import jakarta.inject.Inject;
import jakarta.transaction.Transactional;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotNull;
import jakarta.ws.rs.*;
import jakarta.ws.rs.core.Context;
import jakarta.ws.rs.core.MediaType;
import jakarta.ws.rs.core.Response;
import jakarta.ws.rs.core.UriInfo;
import org.eclipse.microprofile.openapi.annotations.Operation;
import org.eclipse.microprofile.openapi.annotations.enums.SchemaType;
import org.eclipse.microprofile.openapi.annotations.headers.Header;
import org.eclipse.microprofile.openapi.annotations.media.Content;
import org.eclipse.microprofile.openapi.annotations.media.Schema;
import org.eclipse.microprofile.openapi.annotations.parameters.Parameter;
import org.eclipse.microprofile.openapi.annotations.responses.APIResponse;
import org.eclipse.microprofile.openapi.annotations.tags.Tag;

import java.net.URI;
import java.util.List;

@Path("/partidas")
@Produces(MediaType.APPLICATION_JSON)
@Consumes(MediaType.APPLICATION_JSON)
@Tag(name = "Partidas", description = "Cadastro de partidas entre dois times")
public class PartidaResource {

    @Inject
    PartidaRepository partidaRepository;

    @Inject
    TimeRepository timeRepository;

    @Inject
    PalpiteRepository palpiteRepository;

    @Inject
    DesafioRepository desafioRepository;

    @Inject
    BolaoRepository bolaoRepository;

    @Inject
    CarteiraCasaRepository carteiraCasaRepository;

    @Inject
    NotificadorPalpite notificador;

    private static volatile List<String> competicoesAtivasMural = List.of("4351", "4404", "4328", "4335");

    @GET
    @Path("/competicoes-mural")
    @Operation(summary = "Retorna os códigos das competições (1 a 4) selecionadas pelo Admin para o Mural")
    public List<String> obterCompeticoesMural() {
        return competicoesAtivasMural;
    }

    @PUT
    @Path("/competicoes-mural")
    @Operation(summary = "Atualiza as competições (mínimo 1, máximo 4) selecionadas pelo Admin para o Mural")
    public Response atualizarCompeticoesMural(List<String> idsCompeticoes) {
        if (idsCompeticoes == null || idsCompeticoes.isEmpty() || idsCompeticoes.size() > 4) {
            throw new RegraNegocioException("Selecione no mínimo 1 e no máximo 4 competições para o Mural.");
        }
        List<String> limpos = idsCompeticoes.stream()
                .filter(s -> s != null && !s.isBlank())
                .map(String::trim)
                .distinct()
                .toList();
        if (limpos.isEmpty() || limpos.size() > 4) {
            throw new RegraNegocioException("Selecione no mínimo 1 e no máximo 4 competições válidas para o Mural.");
        }
        competicoesAtivasMural = limpos;
        return Response.ok(competicoesAtivasMural).build();
    }

    @GET
    @Operation(summary = "Lista partidas com paginação e filtro opcional por status")
    @APIResponse(responseCode = "200", description = "Página de partidas",
            content = @Content(schema = @Schema(type = SchemaType.ARRAY, implementation = Partida.class)))
    @APIResponse(responseCode = "400", ref = "RequisicaoInvalida")
    @APIResponse(responseCode = "500", ref = "ErroInterno")
    public List<Partida> listar(
            @Parameter(description = "Número da página, começando em 0")
            @QueryParam("pagina") @DefaultValue("0") @Min(0) int pagina,
            @Parameter(description = "Itens por página (1 a 100)")
            @QueryParam("tamanho") @DefaultValue("10") @Min(1) @Max(100) int tamanho,
            @Parameter(description = "Filtra pelo status da partida")
            @QueryParam("status") StatusPartida status) {

        if(status != null) {
            return partidaRepository.filtrarporStatus(status, pagina, tamanho);
        }

        return partidaRepository.listarTodos(pagina, tamanho);
    }

    @GET
    @Path("/{id}")
    @Operation(summary = "Busca uma partida pelo id")
    @APIResponse(responseCode = "200", description = "Partida encontrada",
            content = @Content(schema = @Schema(implementation = Partida.class)))
    @APIResponse(responseCode = "404", ref = "NaoEncontrado")
    @APIResponse(responseCode = "500", ref = "ErroInterno")
    public Response buscarporId(@Parameter(description = "Id da partida") @PathParam("id") Long id) {
        Partida partida = partidaRepository.findById(id);
        if (partida == null) {
            throw new RecursoNaoEncontradoException("Partida", id);
        }

        return Response.ok(partida).build();
    }

    @POST
    @Transactional
    @Operation(summary = "Cadastra uma partida")
    @APIResponse(responseCode = "201", description = "Partida criada",
            headers = @Header(name = "Location", description = "URI da partida criada"),
            content = @Content(schema = @Schema(implementation = Partida.class)))
    @APIResponse(responseCode = "400", ref = "RequisicaoInvalida")
    @APIResponse(responseCode = "422", ref = "RegraNegocio")
    @APIResponse(responseCode = "500", ref = "ErroInterno")
    public Response criar(@Valid @NotNull PartidaRequest corpo, @Context UriInfo uriInfo) {
        Partida partida = new Partida();
        aplicar(partida, corpo);
        partidaRepository.persist(partida);

        URI uri = uriInfo.getAbsolutePathBuilder().path(partida.getId().toString()).build();

        return Response.created(uri).entity(partida).build();
    }

    @PUT
    @Path("/{id}")
    @Transactional
    @Operation(summary = "Atualiza uma partida")
    @APIResponse(responseCode = "200", description = "Partida atualizada",
            content = @Content(schema = @Schema(implementation = Partida.class)))
    @APIResponse(responseCode = "400", ref = "RequisicaoInvalida")
    @APIResponse(responseCode = "404", ref = "NaoEncontrado")
    @APIResponse(responseCode = "422", ref = "RegraNegocio")
    @APIResponse(responseCode = "500", ref = "ErroInterno")
    public Response atualizar(@Parameter(description = "Id da partida") @PathParam("id") Long id,
                              @Valid @NotNull PartidaRequest corpo) {
        Partida existente = partidaRepository.findById(id);

        if(existente == null){
            throw new RecursoNaoEncontradoException("Partida", id);
        }

        aplicar(existente, corpo);
        apurarENotificarPalpitesSeFinalizada(existente);

        return Response.ok(existente).build();
    }

    @DELETE
    @Path("/{id}")
    @Transactional
    @Operation(summary = "Remove uma partida")
    @APIResponse(responseCode = "204", description = "Partida removida")
    @APIResponse(responseCode = "404", ref = "NaoEncontrado")
    @APIResponse(responseCode = "409", ref = "Conflito")
    @APIResponse(responseCode = "500", ref = "ErroInterno")
    public Response remover(@Parameter(description = "Id da partida") @PathParam("id") Long id) {
       boolean deletado = partidaRepository.deleteById(id);

       if(!deletado) {
           throw new RecursoNaoEncontradoException("Partida", id);
       }

       partidaRepository.flush();
       return Response.noContent().build();
    }

    @POST
    @Path("/{id}/apurar")
    @Transactional
    @Operation(summary = "Consulta o placar oficial na API externa via serviço Go, finaliza a partida e apura os palpites")
    @APIResponse(responseCode = "200", description = "Partida apurada com o resultado externo e palpites pontuados",
            content = @Content(schema = @Schema(implementation = Partida.class)))
    @APIResponse(responseCode = "404", ref = "NaoEncontrado")
    @APIResponse(responseCode = "422", ref = "RegraNegocio")
    @APIResponse(responseCode = "500", ref = "ErroInterno")
    public Response apurarResultadoExterno(@Parameter(description = "Id da partida") @PathParam("id") Long id) {
        Partida partida = partidaRepository.findById(id);
        if (partida == null) {
            throw new RecursoNaoEncontradoException("Partida", id);
        }
        String placarExterno = notificador.consultarPlacarExterno(partida)
                .orElseThrow(() -> new RegraNegocioException(
                        "Não foi possível obter um placar finalizado na API externa para " + partida.getDescricao() + "."));
        partida.setPlacar(placarExterno);
        partida.setStatus(StatusPartida.FINALIZADA);
        apurarENotificarPalpitesSeFinalizada(partida);
        return Response.ok(partida).build();
    }

    // Copia o corpo validado para a entidade, resolvendo os ids dos times
    private void aplicar(Partida partida, PartidaRequest corpo) {
        if (corpo.timeCasaId().equals(corpo.timeForaId())) {
            throw new RegraNegocioException("Os times da casa e de fora devem ser diferentes.");
        }
        Time casa = timeRepository.findById(corpo.timeCasaId());
        if (casa == null) {
            throw new RegraNegocioException("O time da casa (id " + corpo.timeCasaId() + ") não existe.");
        }
        Time fora = timeRepository.findById(corpo.timeForaId());
        if (fora == null) {
            throw new RegraNegocioException("O time de fora (id " + corpo.timeForaId() + ") não existe.");
        }
        partida.setTimeCasa(casa);
        partida.setTimeFora(fora);
        partida.setData(corpo.data());
        // Impede regressão acidental de placar (ex.: cache antigo 0x0 tentando sobrescrever 1x0 já registrado)
        if (corpo.placar() != null && partida.getPlacar() != null
                && corpo.status() != StatusPartida.FINALIZADA
                && br.edu.arenapro.domain.PlacarAoVivo.totalGols(corpo.placar()) < br.edu.arenapro.domain.PlacarAoVivo.totalGols(partida.getPlacar())) {
            // Mantém o placar com mais gols já registrado
        } else {
            partida.setPlacar(corpo.placar());
        }
        if (corpo.status() != null) {
            partida.setStatus(corpo.status());
        }
    }

    // Quando a partida tem gol ou e finalizada com placar, apura os pontos, liquida os desafios X1 e dispara as notificacoes via gRPC
    private void apurarENotificarPalpitesSeFinalizada(Partida partida) {
        if (desafioRepository != null && partida.getId() != null) {
            List<DesafioX1> desafios = desafioRepository.listarTodosPorPartida(partida.getId());
            if (partida.getStatus() == StatusPartida.FINALIZADA
                    && partida.getPlacar() != null
                    && !partida.getPlacar().isBlank()) {
                CarteiraCasa carteiraCasa = carteiraCasaRepository != null
                        ? carteiraCasaRepository.obterOuCriar()
                        : new CarteiraCasa();
                for (DesafioX1 desafio : desafios) {
                    desafio.liquidarComPlacarFinal(partida.getPlacar(), carteiraCasa);
                    if (notificador != null) {
                        notificador.notificarResultadoDesafio(desafio);
                    }
                }
            } else if (OpcaoDesafio.placarTemGol(partida.getPlacar())) {
                // Se a partida começou e qualquer time fez gol, convites PENDENTES expiram e devolvem o saldo retido
                for (DesafioX1 desafio : desafios) {
                    desafio.verificarExpiracaoPorGolOuFim();
                }
            }
        }

        if (bolaoRepository != null && partida.getId() != null) {
            CarteiraCasa carteiraCasa = carteiraCasaRepository != null
                    ? carteiraCasaRepository.obterOuCriar()
                    : new CarteiraCasa();
            List<Bolao> boloes = bolaoRepository.listarPorPartida(partida.getId());
            for (Bolao bolao : boloes) {
                br.edu.arenapro.domain.StatusBolao statusAntes = bolao.getStatus();
                bolao.apurarPontosELiquidarSeFinalizado(carteiraCasa);
                if (notificador != null
                        && statusAntes != br.edu.arenapro.domain.StatusBolao.FINALIZADO
                        && bolao.getStatus() == br.edu.arenapro.domain.StatusBolao.FINALIZADO) {
                    notificador.notificarResultadoBolao(bolao);
                }
            }
        }

        if (partida.getStatus() != StatusPartida.FINALIZADA
                || partida.getPlacar() == null
                || partida.getPlacar().isBlank()) {
            return;
        }
        List<Palpite> palpites = palpiteRepository.listarTodosPorPartida(partida.getId());
        for (Palpite palpite : palpites) {
            int pontosAnteriores = palpite.getPontosObtidos() != null ? palpite.getPontosObtidos() : 0;
            int novosPontos = palpite.calcularPontos(partida.getPlacar());
            Usuario usuario = palpite.getUsuario();
            if (usuario != null) {
                int totalAtual = usuario.getPontuacaoTotal() != null ? usuario.getPontuacaoTotal() : 0;
                usuario.setPontuacaoTotal(Math.max(0, totalAtual - pontosAnteriores + novosPontos));
            }
            notificador.notificarResultado(palpite);
        }
    }

}
